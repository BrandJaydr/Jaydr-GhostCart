/**
 * Sync every seller whose eBay clock is due. The worker's timer and the cron
 * route both call this; claims (see schedule.ts) make overlapping calls safe.
 */

import { db } from '@/lib/db/index';
import { EbaySyncError } from '@/lib/ebay/connection';
import { claimSeller, recordFailure, recordSuccess } from '@/lib/ebay/schedule';
import { syncEbayAccount, syncEbayActivity } from '@/lib/ebay/sync-account';
import { postSyncFailureNotice } from '@/lib/notifications/sources/ebay';

/** Stop starting new sellers after this long: hosts cap a request at about 60 seconds. */
const START_BUDGET_MS = 40_000;

export interface DueSummary {
  due: number;
  synced: number;
  failed: number;
  /** Claimed by another run between listing and claiming. */
  skipped: number;
}

type Outcome = 'synced' | 'failed' | 'skipped';

async function syncOne(tenantId: string, now: () => Date): Promise<Outcome> {
  const start = now();
  const claim = await claimSeller(tenantId, start);
  if (!claim) return 'skipped';

  const { scope, firstFailure } = claim;
  try {
    const result =
      scope === 'full'
        ? await syncEbayAccount(tenantId, { now }, { notifyFailure: firstFailure })
        : await syncEbayActivity(tenantId, { now });

    // The seller has been told, and is not due again until they reconnect.
    if (result.needsReconnect) return 'failed';

    if (scope === 'full') await recordSuccess(tenantId, 'full', start);
    if (result.orders) {
      if (scope === 'light') await recordSuccess(tenantId, 'light', start);
      return 'synced';
    }
    await recordFailure(tenantId, 'light', start);
    if (result.ebayError && firstFailure) await postSyncFailureNotice(tenantId, result.ebayError);
    return 'failed';
  } catch (err) {
    const kind = err instanceof EbaySyncError ? err.kind : null;
    if (kind === 'needs_reconnect' || kind === 'not_connected') return 'failed';
    if (!kind) console.error('[ebay schedule] sync failed for one seller:', (err as Error).message);
    await recordFailure(tenantId, scope, start);
    return 'failed';
  }
}

export async function runDueEbaySyncs(
  { now = () => new Date(), budgetMs = START_BUDGET_MS }: { now?: () => Date; budgetMs?: number } = {},
): Promise<DueSummary> {
  const total: DueSummary = { due: 0, synced: 0, failed: 0, skipped: 0 };
  let ids: string[];
  try {
    ids = (await db.query<{ tenant_id: string }>('SELECT tenant_id FROM ebay_sync_tenants_due()')).rows.map((r) => r.tenant_id);
  } catch (err) {
    console.error('[ebay schedule] could not list sellers to sync:', (err as Error).message);
    return total;
  }

  total.due = ids.length;
  const deadline = now().getTime() + budgetMs;
  for (const id of ids) {
    if (now().getTime() >= deadline) break;
    try {
      total[await syncOne(id, now)] += 1;
    } catch (err) {
      total.failed += 1;
      console.error('[ebay schedule] could not record a sync:', (err as Error).message);
    }
  }
  return total;
}
