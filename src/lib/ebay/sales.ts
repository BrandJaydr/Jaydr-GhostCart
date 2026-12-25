/** Read synced eBay orders back out, with profit worked out per order. */

import { withTenant } from '@/lib/db/index';
import { orderProfit, totalSales, type OrderProfit, type SalesTotals } from '@/lib/ebay/profit';

export const SALES_RANGES = [7, 30, 90] as const;
export type SalesRange = (typeof SALES_RANGES)[number];
const MAX_ORDERS = 2000;

export interface SaleRow {
  orderId: string;
  orderedAt: string;
  currency: string;
  buyerCountry: string | null;
  fulfillmentStatus: string | null;
  titles: string[];
  itemCount: number;
  profit: OrderProfit;
}

export interface SalesReport {
  days: SalesRange;
  totals: SalesTotals;
  rows: SaleRow[];
  /** True when the range held more orders than we read. */
  truncated: boolean;
}

interface DbRow {
  order_id: string;
  ordered_at: string;
  currency: string;
  buyer_country: string | null;
  fulfillment_status: string | null;
  cancelled: boolean;
  items_cents: number;
  shipping_cents: number;
  fee_cents: number;
  refund_cents: number;
  lines: Array<{ title: string; quantity: number; unit: number | null }>;
}

export function parseRange(value: string | undefined): SalesRange {
  const n = Number(value);
  return (SALES_RANGES as readonly number[]).includes(n) ? (n as SalesRange) : 30;
}

export async function loadSales(tenantId: string, days: SalesRange, limitRows = 50): Promise<SalesReport> {
  const res = await withTenant(tenantId, (client) =>
    client.query(
      `SELECT o.order_id, o.ordered_at, o.currency, o.buyer_country, o.fulfillment_status, o.cancelled,
              o.items_cents, o.shipping_cents, o.fee_cents, o.refund_cents,
              COALESCE(json_agg(json_build_object('title', l.title, 'quantity', l.quantity, 'unit', l.unit_cost_cents)
                                ORDER BY l.line_item_id) FILTER (WHERE l.id IS NOT NULL), '[]'::json) AS lines
         FROM ebay_orders o
         LEFT JOIN ebay_order_lines l ON l.tenant_id = o.tenant_id AND l.order_id = o.order_id
        WHERE o.tenant_id = $1 AND o.ordered_at >= now() - make_interval(days => $2)
        GROUP BY o.id
        ORDER BY o.ordered_at DESC
        LIMIT $3`,
      [tenantId, days, MAX_ORDERS + 1],
    ),
  );

  const all = res.rows as DbRow[];
  const truncated = all.length > MAX_ORDERS;
  const used = truncated ? all.slice(0, MAX_ORDERS) : all;

  const toOrder = (r: DbRow) => ({
    currency: r.currency,
    cancelled: r.cancelled,
    itemsCents: r.items_cents,
    shippingCents: r.shipping_cents,
    feeCents: r.fee_cents,
    refundCents: r.refund_cents,
    lines: r.lines.map((l) => ({ quantity: l.quantity, unitCostCents: l.unit })),
  });

  return {
    days,
    truncated,
    totals: totalSales(used.map(toOrder)),
    rows: used.slice(0, limitRows).map((r) => ({
      orderId: r.order_id,
      orderedAt: r.ordered_at,
      currency: r.currency,
      buyerCountry: r.buyer_country,
      fulfillmentStatus: r.fulfillment_status,
      titles: r.lines.map((l) => l.title).filter(Boolean),
      itemCount: r.lines.reduce((s, l) => s + l.quantity, 0),
      profit: orderProfit(toOrder(r)),
    })),
  };
}
