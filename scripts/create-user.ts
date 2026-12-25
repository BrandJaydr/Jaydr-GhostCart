/* eslint-disable no-console */
/**
 * Create a GhostCart account (new workspace + owner), or reset its password.
 *
 *   DATABASE_URL=... npx tsx scripts/create-user.ts <email> <password> ["Name"] ["Workspace"]
 *
 * If the email already exists, its password is replaced instead.
 * Requires migration 0018 (npm run db:migrate).
 */
import pg from 'pg';
import { hashPassword, MIN_PASSWORD_LENGTH } from '../src/lib/auth/password';

async function main(): Promise<void> {
  const [email, password, name, workspace] = process.argv.slice(2);
  const url = process.env.DATABASE_URL;
  if (!url || !email || !password) {
    console.error('Usage: DATABASE_URL=... npx tsx scripts/create-user.ts <email> <password> ["Name"] ["Workspace"]');
    process.exit(1);
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    console.error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    process.exit(1);
  }

  const sslMode = (process.env.DATABASE_SSL ?? '').toLowerCase();
  const useSsl = sslMode === 'true' || sslMode === 'verify';
  const parsed = new URL(url);
  if (useSsl) parsed.searchParams.delete('sslmode');
  const client = new pg.Client({
    connectionString: parsed.toString(),
    ...(useSsl ? { ssl: { rejectUnauthorized: sslMode === 'verify' } } : {}),
  });
  await client.connect();

  try {
    const hashed = await hashPassword(password);
    const updated = await client.query<{ ok: boolean }>('SELECT auth_set_password($1, $2) AS ok', [email, hashed]);
    if (updated.rows[0]?.ok) {
      console.log(`Password updated for ${email}.`);
      return;
    }
    await client.query('SELECT * FROM auth_register($1, $2, $3, $4)', [
      email,
      hashed,
      name ?? email.split('@')[0],
      workspace ?? 'My workspace',
    ]);
    console.log(`Created ${email} with a new workspace "${workspace ?? 'My workspace'}".`);
  } finally {
    await client.end();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
