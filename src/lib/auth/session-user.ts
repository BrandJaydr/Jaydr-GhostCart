import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth/config';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';

/**
 * Resolve the authenticated user's database UUID inside their own tenant scope.
 *
 * The session's `user.id` is an auth-provider id (for example `dev-user-1`),
 * while feedback/review rows reference `users.id` (a UUID). Look the user up by
 * the verified session email so ownership comes from the session, never from a
 * caller-supplied value.
 */
export async function getAuthenticatedUserId(): Promise<string | null> {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return null;
  }

  const session = await getServerSession(authOptions);
  const user = session?.user as { email?: unknown } | null | undefined;
  const email = typeof user?.email === 'string' ? user.email : null;
  if (!email) {
    return null;
  }

  const rows = await withTenant(tenantId, (client) =>
    client.query('SELECT id FROM users WHERE tenant_id = $1 AND email = $2 LIMIT 1', [
      tenantId,
      email,
    ]),
  );

  return typeof rows.rows[0]?.id === 'string' ? (rows.rows[0].id as string) : null;
}
