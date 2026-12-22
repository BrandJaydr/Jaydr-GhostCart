import type { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/api/response';
import { checkCronAuth } from '@/lib/cron/auth';
import { runTick } from '@/lib/cron/tick';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Regular background work for hosts that cannot keep a worker running: a cron job
 * calls this with `Authorization: Bearer $CRON_SECRET` (see scripts/cron-ping.sh).
 * It sends waiting notifications and syncs the eBay accounts that are due. Safe to
 * overlap with itself and with the worker. The answer holds counts only.
 */
async function handle(req: NextRequest) {
  const auth = checkCronAuth(req);
  if (auth === 'unset') return apiError('Scheduled work is not set up on this server', null, 503);
  if (auth === 'denied') return apiError('Unauthorized', null, 401);
  try {
    return apiSuccess(await runTick());
  } catch (err) {
    console.error('[api/cron/tick] error:', (err as Error).message);
    return apiError('Scheduled work failed', null, 500);
  }
}

export const POST = handle;
// Some cron services can only send GET. The bearer token is required either way.
export const GET = handle;
