import type { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/api/response';
import { checkCronAuth } from '@/lib/cron/auth';
import { runAllDeliveries } from '@/lib/notifications/deliver';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * The delivery job for hosts that cannot keep a worker running: a free cron
 * service calls this every few minutes with `Authorization: Bearer $CRON_SECRET`.
 * /api/cron/tick does this and the eBay syncs; prefer it for new setups.
 */
async function handle(req: NextRequest) {
  const auth = checkCronAuth(req);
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
