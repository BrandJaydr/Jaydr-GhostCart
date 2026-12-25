import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getAuthenticatedUserId } from '@/lib/auth/session-user';
import { listNotices, touchSeen, unreadCount } from '@/lib/notifications/store';
import { NOTICE_TYPES } from '@/lib/notifications/types';

const Query = z.object({
  filter: z.enum(['all', 'unread']).default('all'),
  type: z.enum(NOTICE_TYPES as [string, ...string[]]).optional(),
  dismissed: z.enum(['1', 'true']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  before: z.string().datetime().optional(),
  visible: z.enum(['1']).optional(),
});

/**
 * GET /api/notifications
 * The caller's inbox, newest first, plus the unread count. The browser polls
 * this every 30 s; `visible=1` means the tab is on screen, which is how
 * GhostCart knows the user is active.
 */
export async function GET(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams.entries()));
  if (!parsed.success) return apiError('Invalid query parameters', parsed.error.flatten().fieldErrors, 400);
  const q = parsed.data;

  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) return apiError('Unauthorized', null, 401);
    if (q.visible) await touchSeen(tenantId, userId);
    const [items, unread] = await Promise.all([
      listNotices(tenantId, userId, {
        filter: q.filter,
        type: q.type as (typeof NOTICE_TYPES)[number] | undefined,
        includeDismissed: q.dismissed !== undefined,
        limit: q.limit,
        before: q.before,
      }),
      unreadCount(tenantId, userId),
    ]);
    return apiSuccess({ items, unread, now: new Date().toISOString() });
  } catch (err) {
    console.error('[api/notifications] GET error:', (err as Error).message);
    return apiError('Couldn’t load notifications', null, 500);
  }
}
