/**
 * Sync the seller's eBay listings (active, sold, unsold) into ebay_listings.
 * Docs/EBAY_ACCOUNT_SYNC_PLAN.md §5.
 *
 * Rules:
 *  - Upsert by (tenant, item id); nothing is ever deleted.
 *  - An item in several lists takes the most current status: active > sold > unsold.
 *  - Items that were active last time but are in none of this run's lists are
 *    marked "ended", but only when the whole active list was read.
 *  - A failure in the sold or unsold list doesn't throw away a good active list.
 *  - A rejected token marks the connection "needs reconnect" and stops.
 */

import { withTenant } from '@/lib/db/index';
import {
  EbayTradingError,
  fetchSellingPage,
  type EbaySellingItem,
  type SellingList,
} from '@/lib/adapters/ebay/trading';
import {
  EbaySyncError,
  getEbayAccess,
  markNeedsReconnect,
  type ConnectionDeps,
} from './connection';

/** Safety cap: 50 pages × 200 entries = 10,000 items per list. */
export const MAX_PAGES_PER_LIST = 50;
const UPSERT_CHUNK = 100;

export interface SyncDeps extends ConnectionDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface SyncSummary {
  active: number;
  sold: number;
  unsold: number;
  /** Items that stopped appearing in the active list and were marked ended. */
  ended: number;
  /** Items now linked to a GhostCart listing draft. */
  linked: number;
  /** True when sold or unsold couldn't be read; the rest was still saved. */
  partial: boolean;
  warnings: string[];
}

async function readList(
  list: SellingList,
  access: { accessToken: string; environment: 'sandbox' | 'production' },
  deps: SyncDeps,
): Promise<{ items: EbaySellingItem[]; complete: boolean }> {
  const items: EbaySellingItem[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const res = await fetchSellingPage({ ...access, list, page, fetchImpl: deps.fetchImpl, sleep: deps.sleep });
    items.push(...res.items);
    totalPages = res.totalPages;
    page += 1;
  } while (page <= totalPages && page <= MAX_PAGES_PER_LIST);
  return { items, complete: totalPages <= MAX_PAGES_PER_LIST };
}

const COLUMNS = [
  'item_id', 'sku', 'title', 'status', 'listing_type', 'view_url', 'image_url', 'price_cents', 'currency',
  'quantity_available', 'quantity_sold', 'watch_count', 'bid_count', 'best_offer_count', 'start_time', 'end_time', 'raw',
] as const;

function rowValues(i: EbaySellingItem): unknown[] {
  return [
    i.itemId, i.sku, i.title, i.status, i.listingType, i.viewUrl, i.imageUrl, i.priceCents, i.currency,
    i.quantityAvailable, i.quantitySold, i.watchCount, i.bidCount, i.bestOfferCount, i.startTime, i.endTime,
    JSON.stringify(i),
  ];
}

export async function syncEbayListings(tenantId: string, deps: SyncDeps = {}): Promise<SyncSummary> {
  const runStart = (deps.now ?? (() => new Date()))();
  const access = await getEbayAccess(tenantId, deps);
  const warnings: string[] = [];

  try {
    // Active first: it matters most, and the only list whose failure aborts the run.
    const active = await readList('active', access, deps);
    const lists: Record<SellingList, EbaySellingItem[]> = { active: active.items, sold: [], unsold: [] };
    for (const list of ['sold', 'unsold'] as const) {
      try {
        lists[list] = (await readList(list, access, deps)).items;
      } catch (err) {
        if (err instanceof EbayTradingError && err.needsReconnect) throw err;
        warnings.push(`Couldn't read ${list} listings: ${(err as Error).message}`);
      }
    }

    // Lowest priority first so later lists overwrite earlier ones.
    const merged = new Map<string, EbaySellingItem>();
    for (const list of ['unsold', 'sold', 'active'] as const) {
      for (const item of lists[list]) merged.set(item.itemId, item);
    }
    const all = [...merged.values()];

    const { ended, linked } = await withTenant(tenantId, async (client) => {
      for (let start = 0; start < all.length; start += UPSERT_CHUNK) {
        const chunk = all.slice(start, start + UPSERT_CHUNK);
        const params: unknown[] = [tenantId, runStart];
        const tuples = chunk.map((item) => {
          const base = params.length;
          params.push(...rowValues(item));
          const ph = COLUMNS.map((c, n) => `$${base + n + 1}${c === 'raw' ? '::jsonb' : ''}`);
          return `($1, ${ph.join(', ')}, $2)`;
        });
        await client.query(
          `INSERT INTO ebay_listings (tenant_id, ${COLUMNS.join(', ')}, synced_at)
           VALUES ${tuples.join(', ')}
           ON CONFLICT (tenant_id, item_id) DO UPDATE SET
             ${COLUMNS.filter((c) => c !== 'item_id').map((c) => `${c} = EXCLUDED.${c}`).join(', ')},
             synced_at = EXCLUDED.synced_at`,
          params,
        );
      }

      let endedCount = 0;
      if (active.complete) {
        const r = await client.query(
          `UPDATE ebay_listings SET status = 'ended'
            WHERE tenant_id = $1 AND status = 'active' AND synced_at < $2`,
          [tenantId, runStart],
        );
        endedCount = r.rowCount ?? 0;
      } else {
        warnings.push('The active list was longer than we read, so nothing was marked ended.');
      }

      // Link to our drafts: by the item id eBay gave us at publish, then by SKU
      // (the CSV path: the file's CustomLabel is the draft's SKU).
      const byId = await client.query(
        `UPDATE ebay_listings e SET listing_draft_id = d.id
           FROM listing_drafts d
          WHERE e.tenant_id = $1 AND d.tenant_id = $1
            AND e.listing_draft_id IS NULL AND d.marketplace_listing_id = e.item_id`,
        [tenantId],
      );
      const bySku = await client.query(
        `UPDATE ebay_listings e
            SET listing_draft_id = (
              SELECT d.id FROM listing_drafts d
               WHERE d.tenant_id = e.tenant_id AND d.marketplace = 'ebay' AND d.sku = e.sku
               ORDER BY d.updated_at DESC LIMIT 1)
          WHERE e.tenant_id = $1 AND e.listing_draft_id IS NULL AND e.sku IS NOT NULL`,
        [tenantId],
      );

      await client.query(
        `UPDATE marketplace_connections
            SET last_sync_at = $2, last_sync_error = $3, needs_reconnect = false
          WHERE tenant_id = $1 AND marketplace = 'ebay'`,
        [tenantId, runStart, warnings.length ? warnings.join(' ').slice(0, 500) : null],
      );

      return { ended: endedCount, linked: (byId.rowCount ?? 0) + (bySku.rowCount ?? 0) };
    });

    return {
      active: lists.active.length,
      sold: lists.sold.length,
      unsold: lists.unsold.length,
      ended,
      linked,
      partial: warnings.length > 0,
      warnings,
    };
  } catch (err) {
    if (err instanceof EbayTradingError) {
      if (err.needsReconnect) {
        await markNeedsReconnect(tenantId, 'eBay rejected the saved connection.');
        throw new EbaySyncError('eBay rejected the saved connection. Reconnect eBay to continue.', 'needs_reconnect');
      }
      await recordError(tenantId, err.message);
      throw new EbaySyncError(err.message, 'ebay_error');
    }
    if (err instanceof EbaySyncError) throw err;
    await recordError(tenantId, (err as Error).message);
    throw err;
  }
}

async function recordError(tenantId: string, message: string): Promise<void> {
  try {
    await withTenant(tenantId, (client) =>
      client.query(
        `UPDATE marketplace_connections SET last_sync_error = $2
          WHERE tenant_id = $1 AND marketplace = 'ebay'`,
        [tenantId, message.slice(0, 500)],
      ),
    );
  } catch {
    // Recording the error must never hide the original one.
  }
}
