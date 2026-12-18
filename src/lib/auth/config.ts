import type { AuthOptions, User } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import { verifyPassword } from '@/lib/auth/password';

/** The seeded dev tenant from migration 0003 — the only tenant the dev stub may use. */
const SEEDED_DEV_TENANT_ID = '00000000-0000-0000-0000-000000000001';

/** Failed sign-ins allowed per email (per server instance) before a cool-down. */
const MAX_FAILED_ATTEMPTS = 10;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const failedAttempts = new Map<string, { count: number; firstAt: number }>();

function isLockedOut(email: string): boolean {
  const entry = failedAttempts.get(email);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > LOCKOUT_WINDOW_MS) {
    failedAttempts.delete(email);
    return false;
  }
  return entry.count >= MAX_FAILED_ATTEMPTS;
}

function recordFailure(email: string): void {
  const entry = failedAttempts.get(email);
  if (!entry || Date.now() - entry.firstAt > LOCKOUT_WINDOW_MS) {
    failedAttempts.set(email, { count: 1, firstAt: Date.now() });
  } else {
    entry.count += 1;
  }
}

/**
 * Development-only seeded login (kept from Stage 1). Never valid outside
 * `NODE_ENV=development`; misconfigured seed values fail closed.
 */
function authorizeDevStub(email: string, password: string): User | null {
  if (process.env.NODE_ENV !== 'development') return null;

  const devUserEmail = process.env.DEV_SEED_EMAIL;
  const devUserPassword = process.env.DEV_SEED_PASSWORD;
  const devTenantId = process.env.DEV_TENANT_ID;

  if (
    typeof devUserEmail !== 'string' ||
    devUserEmail.trim() === '' ||
    typeof devUserPassword !== 'string' ||
    devUserPassword.trim() === '' ||
    typeof devTenantId !== 'string' ||
    devTenantId.trim() === '' ||
    devTenantId !== SEEDED_DEV_TENANT_ID
  ) {
    return null;
  }

  if (email !== devUserEmail || password !== devUserPassword) return null;

  return {
    id: 'dev-user-1',
    name: 'Dev User',
    email: devUserEmail,
    tenantId: devTenantId,
    workspaceName: 'Dev Tenant',
  };
}

/** Real accounts: `users` rows with a scrypt password hash (migration 0018). */
async function authorizeAccount(email: string, password: string): Promise<User | null> {
  if (!process.env.DATABASE_URL) return null;
  try {
    const { db } = await import('@/lib/db/index');
    const result = await db.query(
      'SELECT id, tenant_id, email, hashed_password, display_name, tenant_name FROM auth_find_user($1)',
      [email],
    );
    const row = result.rows[0] as
      | {
          id: string;
          tenant_id: string;
          email: string;
          hashed_password: string | null;
          display_name: string | null;
          tenant_name: string | null;
        }
      | undefined;

    if (!row || !(await verifyPassword(password, row.hashed_password))) return null;

    await db.query('SELECT auth_touch_login($1)', [row.id]).catch(() => undefined);

    return {
      id: row.id,
      name: row.display_name ?? row.email.split('@')[0] ?? row.email,
      email: row.email,
      tenantId: row.tenant_id,
      workspaceName: row.tenant_name ?? 'My workspace',
    };
  } catch (err) {
    console.error('[auth] account lookup failed:', (err as Error).message);
    return null;
  }
}

export const authOptions: AuthOptions = {
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (
          !credentials ||
          typeof credentials.email !== 'string' ||
          typeof credentials.password !== 'string' ||
          credentials.email.trim() === '' ||
          credentials.password.trim() === ''
        ) {
          return null;
        }

        const email = credentials.email.trim();
        const key = email.toLowerCase();
        if (isLockedOut(key)) return null;

        const user =
          authorizeDevStub(email, credentials.password) ??
          (await authorizeAccount(email, credentials.password));

        if (!user) {
          recordFailure(key);
          return null;
        }
        failedAttempts.delete(key);
        return user;
      },
    }),
  ],
  session: {
    strategy: 'jwt',
    maxAge: 7 * 24 * 60 * 60,
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.tenantId = user.tenantId;
        token.workspaceName = user.workspaceName;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id;
        session.user.tenantId = token.tenantId;
        session.user.workspaceName = token.workspaceName;
      }
      return session;
    },
  },
  pages: {
    signIn: '/sign-in',
  },
};
