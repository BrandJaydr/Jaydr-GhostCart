/**
 * Read a seller's eBay orders into GhostCart (Fulfillment API) and work out
 * what each item cost, so the Selling page can show real profit.
 *
 * Incremental: after the first run (last 90 days) only orders changed since
 * the previous run are fetched, with an hour of overlap for safety.
 */

import { withTenant } from '@/lib/db/index';
import { fetchOrdersPage, type EbayOrder } from '@/lib/adapters/ebay/fulfillment';
import { EbayTradingError } from '@/lib/adapters/ebay/trading';
import { EbaySyncError, getEbayAccess, markNeedsReconnect, type ConnectionDeps } from '@/lib/ebay/connection';

export const FIRST_SYNC_DAYS = 90;
export const MAX_ORDER_PAGES = 50;
const OVERLAP_MS = 60 * 60 * 1000;
const NEXT_POLL_MS = 15 * 60 * 1000;
const CHUNK = 100;

export interface OrderSyncDeps extends ConnectionDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface OrderSyncSummary {
  orders: number;
  /** Orders stored for the first time in this run (the rest were updates). */
  newOrders: number;
  /** True when no earlier orders sync had completed: this run read history, not news. */
  firstRun: boolean;
  /** Lines in this run still without a supplier cost (so profit shows "cost unknown"). */
  linesWithoutCost: number;
  warnings: string[];
}

const ORDER_COLS = [
  'order_id', 'payment_status', 'fulfillment_status', 'cancelled', 'buyer_country', 'currency', 'items_cents',
  'shipping_cents', 'tax_cents', 'fee_cents', 'refund_cents', 'total_cents', 'ordered_at', 'modified_at',
] as const;

const orderValues = (o: EbayOrder): unknown[] => [
  o.orderId, o.paymentStatus, o.fulfillmentStatus, o.cancelled, o.buyerCountry, o.currency, o.itemsCents,
  o.shippingCents, o.taxCents, o.feeCents, o.refundCents, o.totalCents, o.orderedAt, o.modifiedAt,
];

const LINE_COLS = ['order_id', 'line_item_id', 'item_id', 'sku', 'title', 'quantity', 'line_cents'] as const;

/**
 * Fill in the supplier cost on lines that don't have one yet. A line's draft is
 * found by eBay item id (set when GhostCart published) or by SKU. A product
 * with variations only gets a cost when the line's SKU matches a variation;
 * otherwise it stays unknown. A cost in another currency is not converted.
 */
const CAPTURE_COST_SQL = `
  UPDATE ebay_order_lines l
     SET unit_cost_cents = c.cost, cost_source = c.src
    FROM (
      SELECT l2.id AS line_id,
             CASE
               WHEN v.id IS NOT NULL AND v.price_cents IS NOT NULL AND v.currency = o.currency THEN v.price_cents
               WHEN v.id IS NULL AND NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id)
                    AND p.currency = o.currency THEN p.supplier_price_cents
             END AS cost,
             CASE WHEN v.id IS NOT NULL THEN 'variant' ELSE 'product' END AS src
        FROM ebay_order_lines l2
        JOIN ebay_orders o ON o.tenant_id = l2.tenant_id AND o.order_id = l2.order_id
        JOIN LATERAL (
          SELECT d.product_id
            FROM listing_drafts d
           WHERE d.tenant_id = l2.tenant_id AND d.marketplace = 'ebay'
             AND ((l2.item_id IS NOT NULL AND d.marketplace_listing_id = l2.item_id)
               OR (l2.sku IS NOT NULL AND d.sku = l2.sku))
           ORDER BY (d.marketplace_listing_id = l2.item_id) DESC NULLS LAST, d.updated_at DESC
           LIMIT 1
        ) dd ON true
        JOIN products p ON p.id = dd.product_id AND p.tenant_id = l2.tenant_id
        LEFT JOIN product_variants v ON v.product_id = p.id AND v.sku = l2.sku
       WHERE l2.tenant_id = $1 AND l2.unit_cost_cents IS NULL AND l2.order_id = ANY($2::text[])
    ) c
   WHERE l.id = c.line_id AND c.cost IS NOT NULL`;

export async function syncEbayOrders(tenantId: string, deps: OrderSyncDeps = {}): Promise<OrderSyncSummary> {
  const now = deps.now ?? (() => new Date());
  const runStart = now();
  const access = await getEbayAccess(tenantId, deps);
  const warnings: string[] = [];

  try {
    const state = await withTenant(tenantId, (client) =>
      client.query(
        `SELECT last_polled_at FROM polling_state
          WHERE tenant_id = $1 AND marketplace = 'ebay' AND resource_type = 'orders'`,
        [tenantId],
      ),
    );
    const last = state.rows[0]?.last_polled_at ? new Date(state.rows[0].last_polled_at as string) : null;
    const since = last ? new Date(last.getTime() - OVERLAP_MS) : new Date(runStart.getTime() - FIRST_SYNC_DAYS * 86_400_000);

    const orders: EbayOrder[] = [];
    let offset = 0;
    let inconsistent = 0;
    let complete = false;
    for (let page = 1; page <= MAX_ORDER_PAGES; page++) {
      const res = await fetchOrdersPage({ ...access, since, offset, fetchImpl: deps.fetchImpl, sleep: deps.sleep });
      orders.push(...res.orders);
      inconsistent += res.inconsistent;
      if (!res.hasMore || res.orders.length === 0) { complete = true; break; }
      offset += res.orders.length;
    }
    if (!complete) warnings.push('There were more orders than one sync reads. The rest will come on the next sync.');
    if (inconsistent > 0) {
      warnings.push(`${inconsistent} order${inconsistent === 1 ? '' : 's'} had item prices that didn't add up, so their profit may be off.`);
    }

    let newOrders = 0;
    const linesWithoutCost = await withTenant(tenantId, async (client) => {
      for (let start = 0; start < orders.length; start += CHUNK) {
        const chunk = orders.slice(start, start + CHUNK);
        const params: unknown[] = [tenantId, runStart];
        const tuples = chunk.map((o) => {
          const base = params.length;
          params.push(...orderValues(o));
          return `($1, ${ORDER_COLS.map((_, n) => `$${base + n + 1}`).join(', ')}, $2)`;
        });
        const upserted = await client.query<{ inserted: boolean }>(
          `INSERT INTO ebay_orders (tenant_id, ${ORDER_COLS.join(', ')}, synced_at)
           VALUES ${tuples.join(', ')}
           ON CONFLICT (tenant_id, order_id) DO UPDATE SET
             ${ORDER_COLS.filter((c) => c !== 'order_id').map((c) => `${c} = EXCLUDED.${c}`).join(', ')},
             synced_at = EXCLUDED.synced_at
           RETURNING (xmax = 0) AS inserted`,
          params,
        );
        newOrders += upserted.rows.filter((r) => r.inserted).length;
      }

      const lines = orders.flatMap((o) => o.lines.map((l) => ({ orderId: o.orderId, ...l })));
      for (let start = 0; start < lines.length; start += CHUNK) {
        const chunk = lines.slice(start, start + CHUNK);
        const params: unknown[] = [tenantId];
        const tuples = chunk.map((l) => {
          const base = params.length;
          params.push(l.orderId, l.lineItemId, l.itemId, l.sku, l.title, l.quantity, l.lineCents);
          return `($1, ${LINE_COLS.map((_, n) => `$${base + n + 1}`).join(', ')})`;
        });
        // unit_cost_cents is deliberately not updated: once captured it stays.
        await client.query(
          `INSERT INTO ebay_order_lines (tenant_id, ${LINE_COLS.join(', ')})
           VALUES ${tuples.join(', ')}
           ON CONFLICT (tenant_id, order_id, line_item_id) DO UPDATE SET
             item_id = EXCLUDED.item_id, sku = EXCLUDED.sku, title = EXCLUDED.title,
             quantity = EXCLUDED.quantity, line_cents = EXCLUDED.line_cents`,
          params,
        );
      }

      const orderIds = orders.map((o) => o.orderId);
      // Cost for every line we know about, not only this run's: a draft linked
      // since the last sync can now price earlier sales.
      await client.query(CAPTURE_COST_SQL, [tenantId, orderIds]);
      const missing = await client.query(
        `SELECT count(*)::int AS n FROM ebay_order_lines
          WHERE tenant_id = $1 AND unit_cost_cents IS NULL AND order_id = ANY($2::text[])`,
        [tenantId, orderIds],
      );

      if (complete) {
        await client.query(
          `INSERT INTO polling_state (tenant_id, marketplace, resource_type, last_polled_at, next_poll_at)
           VALUES ($1, 'ebay', 'orders', $2, $3)
           ON CONFLICT (tenant_id, marketplace, resource_type)
           DO UPDATE SET last_polled_at = EXCLUDED.last_polled_at, next_poll_at = EXCLUDED.next_poll_at`,
          [tenantId, runStart, new Date(runStart.getTime() + NEXT_POLL_MS)],
        );
      }
      return (missing.rows[0]?.n as number | undefined) ?? 0;
    });

    return { orders: orders.length, newOrders, firstRun: last === null, linesWithoutCost, warnings };
  } catch (err) {
    if (err instanceof EbayTradingError) {
      if (err.needsReconnect) {
        await markNeedsReconnect(tenantId, 'eBay rejected the saved connection when reading orders.');
        throw new EbaySyncError('eBay rejected the saved connection. Reconnect eBay to continue.', 'needs_reconnect');
      }
      throw new EbaySyncError(err.message, 'ebay_error');
    }
    throw err;
  }
}
