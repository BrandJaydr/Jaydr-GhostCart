import pg from 'pg';
import type { PoolClient } from 'pg';

const { Pool } = pg;

/**
 * PostgreSQL Database Client
 *
 * Single shared connection pool for the application.
 * Uses DATABASE_URL from environment (required from day one — Blueprint §3.3).
 *
 * Migrations runner: `npm run db:migrate` → src/db/migrate.ts (implemented).
 *
 * TODO: @agent:archivist Add connection pool monitoring / health check integration
 * TODO: @agent:archivist Configure max connections based on worker + web concurrency
 *
 * @agent:atlas Use `db` pool in API route handlers for all database queries
 */

/**
 * The pool is created lazily on first actual use. Importing this module must
 * never throw: API routes, the worker, and test files all import it, and a
 * missing DATABASE_URL used to crash the whole import chain at module load
 * (build phases and serverless cold starts included) before anything could
 * run (#159). The configuration error is raised where it is actionable —
 * the first attempt to query or connect.
 */
const DATABASE_URL_ERROR =
  'DATABASE_URL environment variable is required to use the database. Set DATABASE_URL before starting the API server or the worker.';

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(DATABASE_URL_ERROR);
  }
  return url;
}

type PoolInstance = InstanceType<typeof Pool>;

/**
 * Connection settings for the pool. Hosted Postgres (Supabase, Neon) needs TLS:
 * set DATABASE_SSL=true. Their certificates chain to a provider CA that Node
 * does not ship, so the connection is encrypted without CA verification
 * (DATABASE_SSL=verify turns verification on when you supply the CA through
 * NODE_EXTRA_CA_CERTS). `sslmode` is removed from the URL so it cannot
 * override these settings.
 */
export function connectionOptions(url: string): { connectionString: string; ssl?: { rejectUnauthorized: boolean } } {
  const mode = (process.env.DATABASE_SSL ?? '').toLowerCase();
  if (mode !== 'true' && mode !== 'verify') return { connectionString: url };
  let connectionString = url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('sslmode');
    connectionString = parsed.toString();
  } catch {
    // Not a URL-shaped connection string: pass it through unchanged.
  }
  return { connectionString, ssl: { rejectUnauthorized: mode === 'verify' } };
}

let poolInstance: PoolInstance | undefined;

/** Shared PostgreSQL connection pool, created on first use. */
function createPool(): PoolInstance {
  if (!poolInstance) {
    poolInstance = new Pool({
      ...connectionOptions(requireDatabaseUrl()),
      // TODO: @agent:archivist Tune pool size: max = (web_concurrency + worker_concurrency) * 2
      // Serverless hosts run many small instances; keep each pool small there.
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return poolInstance;
}

/**
 * Expose the pool through a proxy so the factory runs on first property
 * access, not at module load. Methods are bound to the real pool because
 * pg relies on `this` being the client it created.
 */
function lazyPool(): PoolInstance {
  const resolve = (): PoolInstance => createPool();

  return new Proxy({} as PoolInstance, {
    get(_target, prop) {
      const real = resolve();
      const value = Reflect.get(real, prop) as unknown;
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(real)
        : value;
    },
    set(_target, prop, value) {
      return Reflect.set(resolve(), prop, value);
    },
    has(_target, prop) {
      return Reflect.has(resolve(), prop);
    },
    ownKeys() {
      return Reflect.ownKeys(resolve());
    },
    getOwnPropertyDescriptor(_target, prop) {
      const descriptor = Reflect.getOwnPropertyDescriptor(resolve(), prop);
      return descriptor ? { ...descriptor, configurable: true } : descriptor;
    },
  });
}

/** Shared PostgreSQL connection pool (lazy — see DATABASE_URL_ERROR above) */
export const db: PoolInstance = lazyPool();

/**
 * Well-known seeded dev tenant UUID (migration 0003).
 * @agent:forge/atlas Replace with the authenticated session's tenant UUID once
 * auth (next-auth) is wired in Stage 2.
 */
export const DEV_TENANT_ID = '00000000-0000-0000-0000-000000000001';

/**
 * Set the active tenant for the current transaction via the `ghostcart.tenant_id`
 * GUC that the RLS policies (migration 0003) read. Using `is_local = true`
 * automatically resets the value when the enclosing transaction ends — preventing
 * tenant bleed across pooled connections.
 *
 * Must be called inside a transaction:
 *   const client = await db.connect();
 *   await client.query('BEGIN');
 *   await setTenantContextOn(client, tenantId);
 *   ... tenant-scoped queries ...
 *   await client.query('COMMIT');
 */
export async function setTenantContextOn(
  client: PoolClient,
  tenantId: string,
): Promise<void> {
  await client.query('SELECT set_config($1, $2, true)', [
    'ghostcart.tenant_id',
    tenantId,
  ]);
}

/**
 * Convenience wrapper: opens a transaction, scopes the tenant context to it,
 * runs `work(client)`, then commits. Rolls back and rethrows on error.
 */
export async function withTenant<T>(
  tenantId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await setTenantContextOn(client, tenantId);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Graceful shutdown — drain pool on process exit. Only touches the pool if
 * one was actually created; going through the proxy here would create a
 * pool (and demand DATABASE_URL) just to close it.
 */
process.on('SIGTERM', () => {
  if (poolInstance) {
    poolInstance
      .end()
      .catch((err: Error) => console.error('Error closing DB pool:', err));
  }
});

