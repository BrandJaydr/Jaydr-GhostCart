import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/api/response';
import { runAllDeliveries } from '@/lib/notifications/deliver';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Bearer token check that takes the same time whatever the token is. */
function check(req: NextRequest): 'ok' | 'unset' | 'denied' {
  const secret = process.env.CRON_SECRET;
  if (!secret) return 'unset';
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '');
  if (!m) return 'denied';
  return timingSafeEqual(digest(m[1]), digest(secret)) ? 'ok' : 'denied';
}

/**
 * The delivery job for hosts that cannot keep a worker running: a free cron
 * service calls this every few minutes with `Authorization: Bearer $CRON_SECRET`.
 * It does the same work as the worker's own tick, and is safe to overlap with it.
 */
async function handle(req: NextRequest) {
  const auth = check(req);
  if (auth === 'unset') return apiError('Delivery is not set up on this server', null, 503);
  if (auth === 'denied') return apiError('Unauthorized', null, 401);
  try {
    return apiSuccess(await runAllDeliveries());
  } catch (err) {
    console.error('[api/notifications/deliver] error:', (err as Error).message);
    return apiError('Delivery failed', null, 500);
  }
}

export const POST = handle;
// Some cron services can only send GET. The bearer token is required either way.
export const GET = handle;
