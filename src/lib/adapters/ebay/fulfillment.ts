/**
 * eBay Sell Fulfillment API: read a seller's orders (`getOrders`).
 *
 * Read-only. Only what profit needs is kept: money amounts, the item and SKU
 * on each line, and the buyer's COUNTRY. Buyer name, username and address are
 * deliberately dropped here, before anything reaches the database.
 */

import { ebayFetch, EbayTradingError } from './trading';

export const ORDERS_PER_PAGE = 200;

export interface EbayOrderLine {
  lineItemId: string;
  itemId: string | null;
  sku: string | null;
  title: string;
  quantity: number;
  /** What the buyer paid for these items, before shipping and tax. */
  lineCents: number;
}

export interface EbayOrder {
  orderId: string;
  paymentStatus: string | null;
  fulfillmentStatus: string | null;
  cancelled: boolean;
  buyerCountry: string | null;
  currency: string;
  itemsCents: number;
  shippingCents: number;
  taxCents: number;
  feeCents: number;
  refundCents: number;
  totalCents: number;
  orderedAt: string;
  modifiedAt: string | null;
  lines: EbayOrderLine[];
}

export interface OrdersPage {
  orders: EbayOrder[];
  total: number;
  offset: number;
  hasMore: boolean;
  /** Orders whose line items don't add up to the order's item subtotal. */
  inconsistent: number;
}

export interface FetchOrdersOptions {
  accessToken: string;
  environment: 'sandbox' | 'production';
  /** Only orders changed at or after this time. */
  since: Date;
  offset?: number;
  limit?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export function restBaseUrl(environment: 'sandbox' | 'production'): string {
  // EBAY_REST_URL lets tests and local demos point at a stand-in server.
  return process.env.EBAY_REST_URL || (environment === 'sandbox' ? 'https://api.sandbox.ebay.com' : 'https://api.ebay.com');
}

type Money = { value?: string; currency?: string } | undefined;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const cents = (m: Money): number => {
  const n = Number(m?.value);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function ordersUrl(opts: Pick<FetchOrdersOptions, 'environment' | 'since' | 'offset' | 'limit'>): string {
  const filter = `lastmodifieddate:[${opts.since.toISOString()}..]`;
  const q = new URLSearchParams({
    filter,
    limit: String(opts.limit ?? ORDERS_PER_PAGE),
    offset: String(opts.offset ?? 0),
  });
  return `${restBaseUrl(opts.environment)}/sell/fulfillment/v1/order?${q.toString()}`;
}

/** Turn one eBay order (JSON) into the few fields we keep. Null when it has no usable id or date. */
export function parseOrder(o: Json): EbayOrder | null {
  const orderId = typeof o.orderId === 'string' ? o.orderId : null;
  const orderedAt = typeof o.creationDate === 'string' ? o.creationDate : null;
  if (!orderId || !orderedAt) return null;

  const pricing: Json = o.pricingSummary ?? {};
  const lines: EbayOrderLine[] = (Array.isArray(o.lineItems) ? o.lineItems : [])
    .filter((l: Json) => l && l.lineItemId)
    .map((l: Json) => ({
      lineItemId: String(l.lineItemId),
      itemId: l.legacyItemId ? String(l.legacyItemId) : null,
      sku: l.sku ? String(l.sku) : null,
      title: String(l.title ?? ''),
      quantity: Math.max(1, Number.parseInt(String(l.quantity ?? 1), 10) || 1),
      lineCents: cents(l.lineItemCost),
    }));

  const refunds: Json[] = Array.isArray(o.paymentSummary?.refunds) ? o.paymentSummary.refunds : [];
  const country = o.fulfillmentStartInstructions?.[0]?.shippingStep?.shipTo?.contactAddress?.countryCode;
  const cancelState = o.cancelStatus?.cancelState;

  return {
    orderId,
    paymentStatus: o.orderPaymentStatus ? String(o.orderPaymentStatus) : null,
    fulfillmentStatus: o.orderFulfillmentStatus ? String(o.orderFulfillmentStatus) : null,
    cancelled: cancelState === 'CANCELED',
    buyerCountry: typeof country === 'string' && country.length === 2 ? country.toUpperCase() : null,
    currency: String(pricing.total?.currency ?? pricing.priceSubtotal?.currency ?? 'USD').slice(0, 3).toUpperCase(),
    itemsCents: cents(pricing.priceSubtotal),
    shippingCents: cents(pricing.deliveryCost),
    taxCents: cents(pricing.tax),
    feeCents: cents(o.totalMarketplaceFee),
    refundCents: refunds.reduce((sum, r) => sum + cents(r.amount), 0),
    totalCents: cents(pricing.total),
    orderedAt,
    modifiedAt: typeof o.lastModifiedDate === 'string' ? o.lastModifiedDate : null,
    lines,
  };
}

/** Fetch one page of orders. Retries once on a 429 or 5xx. */
export async function fetchOrdersPage(opts: FetchOrdersOptions): Promise<OrdersPage> {
  const { accessToken, fetchImpl = fetch, sleep = defaultSleep } = opts;
  const offset = opts.offset ?? 0;
  const limit = opts.limit ?? ORDERS_PER_PAGE;

  for (let attempt = 1; ; attempt++) {
    const res = await ebayFetch(fetchImpl, ordersUrl({ ...opts, offset, limit }), {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });

    if (res.status === 401 || res.status === 403) {
      throw new EbayTradingError(`eBay refused the access token for orders (HTTP ${res.status})`, String(res.status), true);
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt < 2) {
        await sleep(500);
        continue;
      }
      throw new EbayTradingError(`eBay is unavailable right now (HTTP ${res.status})`, String(res.status), false, true);
    }
    if (!res.ok) {
      throw new EbayTradingError(`eBay couldn't list orders (HTTP ${res.status})`, String(res.status), false, false);
    }

    let body: Json;
    try {
      body = (await res.json()) as Json;
    } catch {
      throw new EbayTradingError('eBay returned orders we couldn’t read', null, false, true);
    }

    const raw: Json[] = Array.isArray(body.orders) ? body.orders : [];
    const orders = raw.map(parseOrder).filter((o): o is EbayOrder => o !== null);
    const inconsistent = orders.filter(
      (o) => o.lines.length > 0 && Math.abs(o.lines.reduce((s, l) => s + l.lineCents, 0) - o.itemsCents) > 1,
    ).length;
    const total = Number.isFinite(Number(body.total)) ? Number(body.total) : orders.length;
    return {
      orders,
      total,
      offset,
      hasMore: Boolean(body.next) || offset + raw.length < total,
      inconsistent,
    };
  }
}
