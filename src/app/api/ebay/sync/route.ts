import { apiError, apiSuccess } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { EbaySyncError } from '@/lib/ebay/connection';
import { syncEbayAccount } from '@/lib/ebay/sync-account';

// A full sync of a big account can take a while; give it room on hosts that cap functions.
export const maxDuration = 60;

/**
 * POST /api/ebay/sync
 * Read the connected eBay account's listings (active, sold, unsold) with
 * watcher counts, then its orders, into GhostCart. Runs inline, so it works without the worker.
 */
export async function POST() {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  try {
    const summary = await syncEbayAccount(tenantId);
    return apiSuccess(summary);
  } catch (err) {
    if (err instanceof EbaySyncError) {
      if (err.kind === 'not_connected') return apiError(err.message, { code: 'not_connected' }, 409);
      if (err.kind === 'needs_reconnect') return apiError(err.message, { code: 'needs_reconnect' }, 409);
      return apiError(err.message, { code: 'ebay_error' }, 502);
    }
    console.error('[api/ebay/sync] Error:', (err as Error).message);
    return apiError('Couldn’t sync with eBay. Try again in a minute.', null, 500);
  }
}
