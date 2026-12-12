/**
 * eBay Fulfillment API paid-order mapping (GC-206 slice 1, #180).
 *
 * Read-only slice: fetch paid orders via
 * `GET /sell/fulfillment/v1/order` with the `sell.fulfillment` scope the
 * OAuth flow already requests, store them idempotently, and show them
 * in the app. The mapper is deliberately defensive about field names:
 * the Fulfillment API has carried both `totalCost` and
 * `pricingSummary.total`, so money tries both locations. Ship-by is
 * read from the documented per-line-item `shipByDate` only — delivery
 * estimates are kept in the raw payload, never shown as ship-by.
 * Unknown shapes degrade to nulls instead of throwing.
 */

export type RawEBayOrder = Record<string, unknown>;

export interface EBayOrderLineItem {
  title: string | null;
  sku: string | null;
  ebayListingId: string | null;
  quantity: number;
}

export interface EBayPaidOrderRecord {
  ebayOrderId: string;
  fulfillmentStatus: string | null;
  paymentStatus: string | null;
  itemTitle: string | null;
  itemSku: string | null;
  ebayListingId: string | null;
  /** Per-line-item breakdown; itemTitle/quantity below are first-item/summed compat fields. */
  lineItems: EBayOrderLineItem[];
  quantity: number;
  totalValue: string | null;
  currency: string | null;
  placedAt: string | null;
  paidAt: string | null;
  shipByAt: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    const found = asString(value);
    if (found) {
      return found;
    }
  }
  return null;
}

function firstRecordString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const found = asString(record[key]);
    if (found) {
      return found;
    }
  }
  return null;
}

interface Money {
  value: string | null;
  currency: string | null;
}

function asMoney(value: unknown): Money | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }
  return { value: asString(record.value), currency: asString(record.currency) };
}

/**
 * Build the Fulfillment API query for orders created in a window.
 *
 * There is deliberately NO `orderfulfillmentstatus` predicate: that
 * filter takes fulfillment states (NOT_STARTED / IN_PROGRESS /
 * FULFILLED), never PAID — PAID is an `orderPaymentStatus` value.
 * Restricting to unfulfilled states would also drop already-fulfilled
 * paid orders from the 90-day history this slice shows. So the query
 * filters by creation date only, and callers keep orders whose
 * `orderPaymentStatus === 'PAID'` (see syncPaidOrders), across every
 * fulfillment state.
 * eBay filter syntax: comma-separated predicates, `{A,B}` for enum sets.
 */
export function buildPaidOrdersQuery(params: {
  from: Date;
  to: Date;
  limit: number;
  offset: number;
}): string {
  const query = new URLSearchParams();
  query.set(
    'filter',
    `creationdate:[${params.from.toISOString()}..${params.to.toISOString()}]`,
  );
  query.set('limit', String(params.limit));
  query.set('offset', String(params.offset));
  return query.toString();
}

/** True when eBay marks the order paid (orderPaymentStatus, not fulfillment). */
export function isPaidOrder(raw: RawEBayOrder): boolean {
  return asString(raw.orderPaymentStatus) === 'PAID';
}

/**
 * Paid date from the documented Fulfillment API location:
 * `paymentSummary.payments[].paymentDate`. Only PAID payment entries
 * count (an entry with no status field is tolerated, since the sync
 * keeps only order-level PAID orders); a PENDING entry's date is never
 * presented as the paid date. Returns null when no eligible entry has
 * a date, so callers show "—" instead of the order creation date.
 */
export function paidDateFromSummary(raw: RawEBayOrder): string | null {
  const payments = asRecord(raw.paymentSummary)?.payments;
  if (!Array.isArray(payments)) {
    return null;
  }
  const entries = payments
    .map((entry) => asRecord(entry))
    .filter((entry): entry is Record<string, unknown> => entry !== null);
  const paidEntry = entries.find(
    (entry) => asString(entry.paymentStatus) === 'PAID' && asString(entry.paymentDate),
  );
  const unstatedEntry = entries.find(
    (entry) => asString(entry.paymentStatus) === null && asString(entry.paymentDate),
  );
  const chosen = paidEntry ?? unstatedEntry;
  return chosen ? asString(chosen.paymentDate) : null;
}

/**
 * Map one raw Fulfillment API order to the stored record shape.
 * Returns null when the order id is missing (nothing idempotent to key on).
 */
export function mapEBayOrderToRecord(raw: RawEBayOrder): EBayPaidOrderRecord | null {
  const ebayOrderId = asString(raw.orderId);
  if (!ebayOrderId) {
    return null;
  }

  const lineItems = Array.isArray(raw.lineItems) ? raw.lineItems : [];
  const firstItem = lineItems.length > 0 ? asRecord(lineItems[0]) : null;
  const mappedLineItems: EBayOrderLineItem[] = lineItems
    .map((item) => asRecord(item))
    .filter((record): record is Record<string, unknown> => record !== null)
    .map((record) => {
      const qty = Number(record.quantity);
      return {
        title: firstString(
          record.title,
          record.itemTitle,
          asRecord(record.product)?.title,
        ),
        sku: firstString(record.sku, asRecord(record.item)?.sku),
        ebayListingId: firstString(
          record.legacyItemId,
          record.itemId,
          record.listingId,
          asRecord(record.item)?.legacyItemId,
        ),
        quantity: Number.isFinite(qty) && qty > 0 ? qty : 0,
      };
    });
  const quantity = mappedLineItems.reduce((sum, item) => sum + item.quantity, 0);

  const total =
    asMoney(raw.totalCost) ??
    asMoney(asRecord(raw.pricingSummary)?.total) ??
    asMoney(asRecord(raw.pricingSummary)?.originalTotalCost);

  const instructions = asRecord(raw.fulfillmentInstructions);
  const shippingInstructions = asRecord(raw.shippingInstructions);

  // Ship-by lives per line item in the Fulfillment API:
  // lineItems[].lineItemFulfillmentInstructions.shipByDate (eBay Order
  // Management Guide). Delivery estimates (promisedDeliveryDate and
  // friends) are NOT ship-by dates and are deliberately not used here;
  // the raw payload keeps them for later slices.
  let lineItemShipBy: string | null = null;
  for (const item of lineItems) {
    const record = asRecord(item);
    const itemInstructions = record?.lineItemFulfillmentInstructions;
    // Documented shape is a single object ({ shipByDate, ... }); an
    // array of instruction objects is tolerated for compatibility.
    const entries = Array.isArray(itemInstructions)
      ? itemInstructions
      : [asRecord(itemInstructions)];
    for (const entry of entries) {
      const found = entry ? asString(entry.shipByDate) : null;
      if (found) {
        lineItemShipBy = found;
        break;
      }
    }
    if (lineItemShipBy) {
      break;
    }
  }

  return {
    ebayOrderId,
    fulfillmentStatus: asString(raw.orderFulfillmentStatus),
    paymentStatus: asString(raw.orderPaymentStatus),
    itemTitle: firstItem
      ? firstString(
          firstItem.title,
          firstItem.itemTitle,
          asRecord(firstItem.product)?.title,
        )
      : null,
    itemSku: firstItem
      ? firstString(firstItem.sku, asRecord(firstItem.item)?.sku)
      : null,
    ebayListingId: firstItem
      ? firstString(
          firstItem.legacyItemId,
          firstItem.itemId,
          firstItem.listingId,
          asRecord(firstItem.item)?.legacyItemId,
        )
      : null,
    lineItems: mappedLineItems,
    quantity,
    totalValue: total?.value ?? null,
    currency: total?.currency ?? null,
    placedAt: asString(raw.creationDate),
    // Documented location first (paymentSummary PAID entry); top-level
    // paidTime/paymentTime are compatibility fallbacks only. Never the
    // creation date — that is placedAt, shown separately if at all.
    paidAt: paidDateFromSummary(raw) ?? firstString(raw.paidTime, raw.paymentTime),
    shipByAt:
      lineItemShipBy ??
      firstString(
        raw.shipByDate,
        instructions ? firstRecordString(instructions, ['shipByDate']) : null,
        shippingInstructions
          ? firstRecordString(shippingInstructions, ['shipByDate'])
          : null,
      ),
  };
}
