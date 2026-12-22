/**
 * Reading a seller's eBay account. A full sync ("Sync now", and hourly on the
 * schedule) reads listings first (they matter most), then orders, then buyer
 * messages; a light one skips the listings. A problem reading orders or messages
 * never undoes a good listings sync (or each other); it comes back as a warning.
 */

import { syncEbayListings, type SyncDeps, type SyncSummary } from '@/lib/ebay/sync-listings';
import { syncEbayOrders } from '@/lib/ebay/sync-orders';
import { syncEbayMessages } from '@/lib/ebay/sync-messages';
import { runAttention, type AttentionRule } from '@/lib/ebay/attention';
import { EbaySyncError } from '@/lib/ebay/connection';
import {
  postMessageNotices,
  postOrderNotices,
  postReconnectNotice,
  postSyncFailureNotice,
} from '@/lib/notifications/sources/ebay';

export interface ActivitySummary {
  /** Null when orders couldn't be read this time (see warnings). */
  orders: { synced: number; linesWithoutCost: number } | null;
  warnings: string[];
  /** eBay rejected the saved connection. The seller has been told. */
  needsReconnect: boolean;
  /** Why eBay couldn't give us orders, when that was eBay's doing. */
  ebayError: string | null;
}

export type AccountSyncSummary = SyncSummary & ActivitySummary;

async function readActivity(tenantId: string, deps: SyncDeps, rules: AttentionRule[]): Promise<ActivitySummary> {
  const out: ActivitySummary = { orders: null, warnings: [], needsReconnect: false, ebayError: null };

  const failed = async (what: 'orders' | 'messages', err: unknown) => {
    const known = err instanceof EbaySyncError ? err : null;
    if (!known) console.error(`[ebay sync] ${what} failed:`, (err as Error).message);
    out.warnings.push(`Couldn't read ${what}: ${known?.message ?? 'something went wrong'}`);
    if (known?.kind === 'needs_reconnect') {
      out.needsReconnect = true;
      await postReconnectNotice(tenantId, known.message);
    } else if (known?.kind === 'ebay_error' && what === 'orders') {
      out.ebayError = known.message;
    }
  };

  try {
    const orders = await syncEbayOrders(tenantId, deps);
    out.orders = { synced: orders.orders, linesWithoutCost: orders.linesWithoutCost };
    out.warnings.push(...orders.warnings);
    await postOrderNotices(tenantId, { newOrders: orders.newOrders, firstRun: orders.firstRun });
  } catch (err) {
    await failed('orders', err);
  }

  if (!out.needsReconnect) {
    try {
      const messages = await syncEbayMessages(tenantId, deps);
      await postMessageNotices(tenantId, messages);
    } catch (err) {
      await failed('messages', err);
    }
  }

  // Both rules read sales, so without this run's orders they could be wrong.
  if (out.orders) await runAttention(tenantId, rules, (deps.now ?? (() => new Date()))());
  return out;
}

/** The light sync: orders and buyer messages. Never throws for a failed read; see the summary. */
export function syncEbayActivity(tenantId: string, deps: SyncDeps = {}): Promise<ActivitySummary> {
  return readActivity(tenantId, deps, ['selling_fast']);
}

export async function syncEbayAccount(
  tenantId: string,
  deps: SyncDeps = {},
  { notifyFailure = true }: { notifyFailure?: boolean } = {},
): Promise<AccountSyncSummary> {
  let listings: SyncSummary;
  try {
    listings = await syncEbayListings(tenantId, deps);
  } catch (err) {
    // Tell the seller in their inbox, then let the caller see the same error.
    if (err instanceof EbaySyncError) {
      if (err.kind === 'needs_reconnect') await postReconnectNotice(tenantId, err.message);
      else if (err.kind === 'ebay_error' && notifyFailure) await postSyncFailureNotice(tenantId, err.message);
    }
    throw err;
  }

  const activity = await readActivity(tenantId, deps, ['watched', 'selling_fast']);
  const warnings = [...listings.warnings, ...activity.warnings];
  return { ...listings, ...activity, warnings, partial: warnings.length > 0 };
}
