import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getAuthenticatedUserId } from '@/lib/auth/session-user';
import { markRead } from '@/lib/notifications/store';

const Body = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }),
]);

/** POST /api/notifications/read — body `{ ids: string[] }` or `{ all: true }`. */
export async function POST(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return apiError('Send { ids: [...] } or { all: true }', null, 400);

  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) return apiError('Unauthorized', null, 401);
    const updated = await markRead(tenantId, userId, 'all' in parsed.data ? 'all' : parsed.data.ids);
    return apiSuccess({ updated });
  } catch (err) {
    console.error('[api/notifications/read] error:', (err as Error).message);
    return apiError('Couldn’t mark notifications read', null, 500);
  }
}
