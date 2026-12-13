/**
 * Presentation logic for the graphical eBay order cards (GC-206 slice 1, #180).
 *
 * Owner direction 2026-12-12: pulled order data must be readable at a
 * glance — order cards with status (paid / ship-by urgency / shipped)
 * and totals readable without opening raw records. A plain table does
 * not meet acceptance. This module is pure (no React, no fetching) so
 * the status/urgency/total rules are unit-testable on their own.
 *
 * Status vocabulary comes from the Fulfillment API mapper
 * (`src/lib/adapters/ebay/orders.ts`): payment status is
 * `orderPaymentStatus` (PAID is a payment state, never a fulfillment
 * state); fulfillment status is `orderFulfillmentStatus` with values
 * NOT_STARTED / IN_PROGRESS / FULFILLED. A missing or unrecognised
 * value degrades to a neutral label instead of guessing.
 */

export interface OrderCardLineItem {
  title: string | null;
  sku: string | null;
  quantity: number;
}

export interface OrderCardOrder {
  orderId: string;
  fulfillmentStatus: string | null;
  paymentStatus: string | null;
  itemTitle: string | null;
  itemSku: string | null;
  lineItems: OrderCardLineItem[];
  quantity: number;
  totalValue: string | null;
  currency: string | null;
  placedAt: string | null;
  paidAt: string | null;
  shipByAt: string | null;
}

export type ShipByUrgency = 'shipped' | 'overdue' | 'due-soon' | 'on-track' | 'unknown';

export interface OrderCardStatus {
  /** Normalised upper-case payment status, or null when eBay sent none. */
  paymentStatus: string | null;
  isPaid: boolean;
  paymentLabel: string;
  /** Normalised upper-case fulfillment status, or null when eBay sent none. */
  fulfillmentStatus: string | null;
  isShipped: boolean;
  fulfillmentLabel: string;
  urgency: ShipByUrgency;
  urgencyLabel: string;
  /** Whole days from `now` until ship-by (negative when overdue), or null. */
  shipByDays: number | null;
}

/** Ship-by within this many days (and not yet shipped) counts as due soon. */
export const DUE_SOON_DAYS = 2;

function normalized(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const upper = value.trim().toUpperCase();
  return upper.length > 0 ? upper : null;
}

function parseDate(value: string | null): Date | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Whole days from `now` to `target`, negative when target is in the past.
 * Magnitude rounds up in both directions, so any past deadline is at
 * least 1 day overdue (never 0, which would read as "Ship today").
 */
export function wholeDaysUntil(target: Date, now: Date): number {
  const diffMs = target.getTime() - now.getTime();
  if (diffMs === 0) {
    return 0;
  }
  return Math.sign(diffMs) * Math.ceil(Math.abs(diffMs) / 86_400_000);
}

const FULFILLMENT_LABELS: Record<string, string> = {
  NOT_STARTED: 'To ship',
  IN_PROGRESS: 'Preparing to ship',
  FULFILLED: 'Shipped',
};

/**
 * Derive the at-a-glance card status for one order.
 * Shipped (FULFILLED) wins over ship-by urgency: an already-shipped
 * order is never flagged overdue, whatever its ship-by date says.
 */
export function getOrderCardStatus(order: OrderCardOrder, now: Date = new Date()): OrderCardStatus {
  const paymentStatus = normalized(order.paymentStatus);
  const fulfillmentStatus = normalized(order.fulfillmentStatus);
  const isPaid = paymentStatus === 'PAID';
  const isShipped = fulfillmentStatus === 'FULFILLED';

  const shipBy = parseDate(order.shipByAt);
  const shipByDays = shipBy ? wholeDaysUntil(shipBy, now) : null;

  let urgency: ShipByUrgency;
  let urgencyLabel: string;
  if (isShipped) {
    urgency = 'shipped';
    urgencyLabel = 'Shipped';
  } else if (shipByDays === null) {
    urgency = 'unknown';
    urgencyLabel = 'No ship-by date';
  } else if (shipBy && shipBy.getTime() < now.getTime()) {
    // Any past deadline is overdue, even by an hour (ERR-083).
    const overdueDays = Math.max(1, Math.abs(shipByDays ?? 1));
    urgency = 'overdue';
    urgencyLabel = overdueDays === 1 ? 'Overdue by 1 day' : `Overdue by ${overdueDays} days`;
  } else if (shipByDays <= DUE_SOON_DAYS) {
    urgency = 'due-soon';
    urgencyLabel =
      shipByDays === 0 ? 'Ship today' : shipByDays === 1 ? 'Ship within 1 day' : `Ship within ${shipByDays} days`;
  } else {
    urgency = 'on-track';
    urgencyLabel = `Ships in ${shipByDays} days`;
  }

  return {
    paymentStatus,
    isPaid,
    paymentLabel: isPaid ? 'Paid' : paymentStatus ? `Payment: ${paymentStatus}` : 'Payment unknown',
    fulfillmentStatus,
    isShipped,
    fulfillmentLabel: fulfillmentStatus
      ? (FULFILLMENT_LABELS[fulfillmentStatus] ?? `Fulfillment: ${fulfillmentStatus}`)
      : 'Fulfillment unknown',
    urgency,
    urgencyLabel,
    shipByDays,
  };
}

/** Big readable money label: `$1,234.56`, or `12.99 USD` for odd currency codes. */
export function formatOrderTotal(totalValue: string | null, currency: string | null): string {
  if (!totalValue) {
    return '—';
  }
  const amount = Number(totalValue);
  if (!Number.isFinite(amount)) {
    return currency ? `${totalValue} ${currency}` : totalValue;
  }
  if (currency) {
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
    } catch {
      return `${totalValue} ${currency}`;
    }
  }
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export interface OrderTotalsSummary {
  /** Formatted totals, one entry per currency actually present. */
  byCurrency: string[];
  /** Orders included in a grouped per-currency total. */
  counted: number;
  /**
   * Orders with a usable numeric total but no currency code. They are
   * never aggregated together (they could be different currencies), and
   * are reported separately so the UI shows an explicit unavailable count.
   */
  missingCurrencyCount: number;
}

/**
 * Sum order totals per currency. Different currencies are never added
 * together. Orders without a usable numeric total are skipped, and
 * orders with a numeric total but no currency are not grouped under an
 * empty key (that could silently mix currencies); they are counted in
 * `missingCurrencyCount` instead.
 */
export function sumOrderTotals(orders: OrderCardOrder[]): OrderTotalsSummary {
  const sums = new Map<string, number>();
  let counted = 0;
  let missingCurrencyCount = 0;
  for (const order of orders) {
    if (!order.totalValue) {
      continue;
    }
    const amount = Number(order.totalValue);
    if (!Number.isFinite(amount)) {
      continue;
    }
    const key = (order.currency ?? '').trim().toUpperCase();
    if (!key) {
      missingCurrencyCount += 1;
      continue;
    }
    sums.set(key, (sums.get(key) ?? 0) + amount);
    counted += 1;
  }
  const byCurrency = [...sums.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, total]) => formatOrderTotal(String(total), currency));
  return { byCurrency, counted, missingCurrencyCount };
}

/** Orders the owner still needs to act on: not shipped, overdue or due soon. */
export function countNeedsAttention(orders: OrderCardOrder[], now: Date = new Date()): number {
  return orders.filter((order) => {
    const { urgency } = getOrderCardStatus(order, now);
    return urgency === 'overdue' || urgency === 'due-soon';
  }).length;
}

function cardSortKey(order: OrderCardOrder, now: Date): [number, number] {
  const { isShipped } = getOrderCardStatus(order, now);
  if (isShipped) {
    return [2, 0];
  }
  const shipBy = parseDate(order.shipByAt);
  if (!shipBy) {
    return [1, 0];
  }
  // Sort by the actual deadline timestamp, not rounded days, so two
  // orders due the same day still order by who is due sooner (ERR-083).
  return [0, shipBy.getTime()];
}

/**
 * Card order for at-a-glance scanning: unshipped orders by soonest
 * ship-by first, then unshipped orders with no ship-by date, then
 * shipped orders last. Stable for equal keys (input order kept).
 */
export function sortOrdersForCards<T extends OrderCardOrder>(orders: T[], now: Date = new Date()): T[] {
  return orders
    .map((order, index) => ({ order, index, key: cardSortKey(order, now) }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.index - b.index)
    .map(({ order }) => order);
}

/** Human line-item label used on the card body (`Title ×2`, SKU fallback). */
export function lineItemLabel(item: OrderCardLineItem): string {
  const name = item.title ?? item.sku ?? 'Item';
  return item.quantity > 0 ? `${name} ×${item.quantity}` : name;
}

/** All line items for a card, falling back to the first-item compat fields. */
export function cardLineItems(order: OrderCardOrder): string[] {
  if (order.lineItems?.length) {
    return order.lineItems.map(lineItemLabel);
  }
  const fallback = order.itemTitle ?? order.itemSku;
  return fallback ? [lineItemLabel({ title: fallback, sku: null, quantity: order.quantity })] : [];
}
