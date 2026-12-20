/**
 * Real profit on eBay sales. Pure arithmetic, no database, so the rules are
 * easy to read and test.
 *
 *   revenue = items + shipping the buyer paid         (eBay-collected tax is never income)
 *   profit  = revenue − eBay fees − refunds − supplier cost
 *
 * Honest limits, shown to the seller rather than hidden:
 *  - If any line's supplier cost is unknown, the order's profit is unknown
 *    (null). We never treat a missing cost as zero.
 *  - Postage you pay a carrier is not subtracted: GhostCart doesn't know it.
 *  - A fully refunded order is reported as refunded and left out of profit
 *    totals, because whether the goods came back is not something eBay tells us.
 */

export interface SaleLine {
  quantity: number;
  unitCostCents: number | null;
}

export interface SaleOrder {
  cancelled: boolean;
  itemsCents: number;
  shippingCents: number;
  feeCents: number;
  refundCents: number;
  lines: SaleLine[];
}

export type OrderOutcome = 'counted' | 'cancelled' | 'refunded';

export interface OrderProfit {
  outcome: OrderOutcome;
  revenueCents: number;
  feeCents: number;
  refundCents: number;
  /** Total supplier cost, or null when any line's cost is unknown. */
  costCents: number | null;
  /** Profit, or null when it can't be worked out (cost unknown, cancelled or fully refunded). */
  profitCents: number | null;
}

export function orderProfit(o: SaleOrder): OrderProfit {
  const revenueCents = o.itemsCents + o.shippingCents;
  const base = { revenueCents, feeCents: o.feeCents, refundCents: o.refundCents };

  if (o.cancelled) return { ...base, outcome: 'cancelled', revenueCents: 0, feeCents: 0, refundCents: 0, costCents: 0, profitCents: null };

  const known = o.lines.length > 0 && o.lines.every((l) => l.unitCostCents !== null);
  const costCents = known ? o.lines.reduce((s, l) => s + (l.unitCostCents as number) * l.quantity, 0) : null;

  if (o.refundCents > 0 && o.refundCents >= revenueCents) {
    return { ...base, outcome: 'refunded', costCents, profitCents: null };
  }
  return {
    ...base,
    outcome: 'counted',
    costCents,
    profitCents: costCents === null ? null : revenueCents - o.feeCents - o.refundCents - costCents,
  };
}

export interface SalesTotals {
  currency: string;
  orders: number;
  revenueCents: number;
  feeCents: number;
  /** Profit over the orders whose cost is known. */
  profitCents: number;
  /** Orders counted in `orders` whose profit is unknown (supplier cost missing). */
  unknownCostOrders: number;
  refundedOrders: number;
  cancelledOrders: number;
  /** Orders in another currency, left out of the sums above. */
  otherCurrencyOrders: number;
}

export function totalSales(orders: Array<SaleOrder & { currency: string }>): SalesTotals {
  const counts = new Map<string, number>();
  for (const o of orders) if (!o.cancelled) counts.set(o.currency, (counts.get(o.currency) ?? 0) + 1);
  const currency = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';

  const t: SalesTotals = {
    currency, orders: 0, revenueCents: 0, feeCents: 0, profitCents: 0,
    unknownCostOrders: 0, refundedOrders: 0, cancelledOrders: 0, otherCurrencyOrders: 0,
  };
  for (const o of orders) {
    const p = orderProfit(o);
    if (p.outcome === 'cancelled') { t.cancelledOrders += 1; continue; }
    if (o.currency !== currency) { t.otherCurrencyOrders += 1; continue; }
    if (p.outcome === 'refunded') { t.refundedOrders += 1; continue; }
    t.orders += 1;
    t.revenueCents += p.revenueCents - p.refundCents;
    t.feeCents += p.feeCents;
    if (p.profitCents === null) t.unknownCostOrders += 1;
    else t.profitCents += p.profitCents;
  }
  return t;
}
