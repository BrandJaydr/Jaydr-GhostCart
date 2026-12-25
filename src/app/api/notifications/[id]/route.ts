import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getAuthenticatedUserId } from '@/lib/auth/session-user';
import { setDismissed } from '@/lib/notifications/store';

const UUID = z.string().uuid();
const Body = z.object({ dismissed: z.boolean() });

/** PATCH /api/notifications/[id] — `{ dismissed: boolean }` dismisses or restores a notice. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return apiError('Send { dismissed: true | false }', null, 400);
  if (!UUID.safeParse(params.id).success) return apiError('Notification not found', null, 404);

  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) return apiError('Unauthorized', null, 401);
    const ok = await setDismissed(tenantId, userId, params.id, parsed.data.dismissed);
    if (!ok) return apiError('Notification not found', null, 404);
    return apiSuccess({ ok: true });
  } catch (err) {
    console.error('[api/notifications/[id]] error:', (err as Error).message);
    return apiError('Couldn’t update the notification', null, 500);
  }
}
