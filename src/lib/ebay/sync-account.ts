/**
 * "Sync now": listings first (they matter most), then orders, then buyer messages.
 * A problem reading orders or messages never undoes a good listings sync (or each
 * other); it comes back as a warning instead.
 */

import { syncEbayListings, type SyncDeps, type SyncSummary } from '@/lib/ebay/sync-listings';
import { syncEbayOrders, type OrderSyncSummary } from '@/lib/ebay/sync-orders';
import { syncEbayMessages } from '@/lib/ebay/sync-messages';
import { EbaySyncError } from '@/lib/ebay/connection';
import {
  postMessageNotices,
  postOrderNotices,
  postReconnectNotice,
  postSyncFailureNotice,
} from '@/lib/notifications/sources/ebay';

export interface AccountSyncSummary extends SyncSummary {
  /** Null when orders couldn't be read this time (see warnings). */
  orders: { synced: number; linesWithoutCost: number } | null;
}

export async function syncEbayAccount(tenantId: string, deps: SyncDeps = {}): Promise<AccountSyncSummary> {
  let listings: SyncSummary;
  try {
    listings = await syncEbayListings(tenantId, deps);
  } catch (err) {
    // Tell the seller in their inbox, then let the caller see the same error.
    if (err instanceof EbaySyncError) {
      if (err.kind === 'needs_reconnect') await postReconnectNotice(tenantId, err.message);
      else if (err.kind === 'ebay_error') await postSyncFailureNotice(tenantId, err.message);
    }
    throw err;
  }

  let orders: OrderSyncSummary | null = null;
  const warnings = [...listings.warnings];
  try {
    orders = await syncEbayOrders(tenantId, deps);
    warnings.push(...orders.warnings);
    await postOrderNotices(tenantId, { newOrders: orders.newOrders, firstRun: orders.firstRun });
  } catch (err) {
    const msg = err instanceof EbaySyncError ? err.message : 'something went wrong';
    if (!(err instanceof EbaySyncError)) console.error('[ebay sync] orders failed:', (err as Error).message);
    warnings.push(`Couldn't read orders: ${msg}`);
  }

  try {
    const messages = await syncEbayMessages(tenantId, deps);
    await postMessageNotices(tenantId, messages);
  } catch (err) {
    const msg = err instanceof EbaySyncError ? err.message : 'something went wrong';
    if (!(err instanceof EbaySyncError)) console.error('[ebay sync] messages failed:', (err as Error).message);
    warnings.push(`Couldn't read messages: ${msg}`);
  }

  return {
    ...listings,
    warnings,
    partial: warnings.length > 0,
    orders: orders ? { synced: orders.orders, linesWithoutCost: orders.linesWithoutCost } : null,
  };
}
