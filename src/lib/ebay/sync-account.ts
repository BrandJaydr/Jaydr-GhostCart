/**
 * "Sync now": listings first (they matter most), then orders.
 * A problem reading orders never undoes a good listings sync; it comes back
 * as a warning instead.
 */

import { syncEbayListings, type SyncDeps, type SyncSummary } from '@/lib/ebay/sync-listings';
import { syncEbayOrders, type OrderSyncSummary } from '@/lib/ebay/sync-orders';
import { EbaySyncError } from '@/lib/ebay/connection';

export interface AccountSyncSummary extends SyncSummary {
  /** Null when orders couldn't be read this time (see warnings). */
  orders: { synced: number; linesWithoutCost: number } | null;
}

export async function syncEbayAccount(tenantId: string, deps: SyncDeps = {}): Promise<AccountSyncSummary> {
  const listings = await syncEbayListings(tenantId, deps);

  let orders: OrderSyncSummary | null = null;
  const warnings = [...listings.warnings];
  try {
    orders = await syncEbayOrders(tenantId, deps);
    warnings.push(...orders.warnings);
  } catch (err) {
    const msg = err instanceof EbaySyncError ? err.message : 'something went wrong';
    if (!(err instanceof EbaySyncError)) console.error('[ebay sync] orders failed:', (err as Error).message);
    warnings.push(`Couldn't read orders: ${msg}`);
  }

  return {
    ...listings,
    warnings,
    partial: warnings.length > 0,
    orders: orders ? { synced: orders.orders, linesWithoutCost: orders.linesWithoutCost } : null,
  };
}
