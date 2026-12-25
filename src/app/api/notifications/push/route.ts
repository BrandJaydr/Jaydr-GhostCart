import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getAuthenticatedUserId } from '@/lib/auth/session-user';
import { withTenant } from '@/lib/db/index';
import { isPushEndpointAllowed } from '@/lib/notifications/channels/push';

const Subscribe = z.object({
  endpoint: z
    .string()
    .url()
    .startsWith('https://')
    .max(2048)
    .refine((e) => isPushEndpointAllowed(e), 'Not a browser push service'),
  keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(256) }),
});
const Unsubscribe = z.object({ endpoint: z.string().min(1).max(2048) });

async function who() {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return null;
  const userId = await getAuthenticatedUserId();
  return userId ? { tenantId, userId } : null;
}

async function readJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

/** POST — remember this browser so GhostCart can alert it when the user is away. */
export async function POST(req: NextRequest) {
  const me = await who();
  if (!me) return apiError('Unauthorized', null, 401);
  const parsed = Subscribe.safeParse(await readJson(req));
  if (!parsed.success) return apiError('That browser sent an unusable alert registration', null, 400);
  const { endpoint, keys } = parsed.data;

  try {
    await withTenant(me.tenantId, (client) =>
      client.query(
        `INSERT INTO push_subscriptions (tenant_id, user_id, endpoint, p256dh, auth, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (endpoint) DO UPDATE
           SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, failure_count = 0`,
        [me.tenantId, me.userId, endpoint, keys.p256dh, keys.auth, (req.headers.get('user-agent') ?? '').slice(0, 300)],
      ),
    );
    return apiSuccess({ subscribed: true });
  } catch (err) {
    // Another account's row for the same browser is invisible here (row-level security):
    // the insert collides with it. Ask the person to turn alerts off in the other account first.
    const code = (err as { code?: string }).code;
    if (code === '42501' || code === '23505') {
      return apiError('This browser already sends alerts for another GhostCart account. Turn them off there first.', null, 409);
    }
    console.error('[api/notifications/push] POST error:', (err as Error).message);
    return apiError('Couldn’t turn on browser alerts', null, 500);
  }
}

/** DELETE — forget this browser. */
export async function DELETE(req: NextRequest) {
  const me = await who();
  if (!me) return apiError('Unauthorized', null, 401);
  const parsed = Unsubscribe.safeParse(await readJson(req));
  if (!parsed.success) return apiError('Missing the browser to turn off', null, 400);

  try {
    const res = await withTenant(me.tenantId, (client) =>
      client.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [parsed.data.endpoint, me.userId]),
    );
    return apiSuccess({ removed: res.rowCount ?? 0 });
  } catch (err) {
    console.error('[api/notifications/push] DELETE error:', (err as Error).message);
    return apiError('Couldn’t turn off browser alerts', null, 500);
  }
}
