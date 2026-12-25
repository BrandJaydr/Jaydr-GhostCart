import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fetchOrdersPage, ordersUrl, parseOrder, restBaseUrl } from '@/lib/adapters/ebay/fulfillment';
import { EbayTradingError } from '@/lib/adapters/ebay/trading';

const page = JSON.parse(readFileSync(path.join(__dirname, '../fixtures/ebay/orders-page.json'), 'utf8'));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const since = new Date('2026-12-01T00:00:00.000Z');

describe('parseOrder', () => {
  const [a, b, c] = page.orders.map(parseOrder);

  it('reads money as cents, with shipping, tax and eBay fees apart', () => {
    expect(a).toMatchObject({
      orderId: '11-11111-11111', currency: 'USD', itemsCents: 2499, shippingCents: 500, taxCents: 210,
      feeCents: 397, totalCents: 3209, refundCents: 0, paymentStatus: 'PAID', fulfillmentStatus: 'FULFILLED',
    });
  });

  it('keeps the item id, SKU and quantity of each line', () => {
    expect(a.lines).toEqual([
      { lineItemId: '10001', itemId: '110000000001', sku: 'GC-44d121e5', title: "Women's Shoulder Bag", quantity: 1, lineCents: 2499 },
    ]);
    expect(b.lines[0].quantity).toBe(2);
  });

  it('keeps only the buyer country, upper-cased', () => {
    expect(a.buyerCountry).toBe('US');
    expect(b.buyerCountry).toBe('CA');
    expect(c.buyerCountry).toBeNull();
    const dump = JSON.stringify(a);
    expect(dump).not.toContain('should-never-be-stored');
    expect(dump).not.toContain('Private');
    expect(dump).not.toContain('Should Never');
  });

  it('sums refunds and flags cancelled orders', () => {
    expect(b.refundCents).toBe(900);
    expect(c.cancelled).toBe(true);
    expect(a.cancelled).toBe(false);
  });

  it('skips orders with no id or date', () => {
    expect(parseOrder({ creationDate: '2026-12-01T00:00:00Z' })).toBeNull();
    expect(parseOrder({ orderId: '1-1' })).toBeNull();
  });
});

describe('ordersUrl', () => {
  it('filters by last modified time and pages with offset', () => {
    const u = new URL(ordersUrl({ environment: 'sandbox', since, offset: 200 }));
    expect(u.origin).toBe('https://api.sandbox.ebay.com');
    expect(u.pathname).toBe('/sell/fulfillment/v1/order');
    expect(u.searchParams.get('filter')).toBe('lastmodifieddate:[2026-12-01T00:00:00.000Z..]');
    expect(u.searchParams.get('offset')).toBe('200');
    expect(u.searchParams.get('limit')).toBe('200');
  });
  it('uses the production host, and EBAY_REST_URL when set', () => {
    expect(restBaseUrl('production')).toBe('https://api.ebay.com');
    process.env.EBAY_REST_URL = 'http://127.0.0.1:1';
    expect(restBaseUrl('production')).toBe('http://127.0.0.1:1');
    delete process.env.EBAY_REST_URL;
  });
});

describe('fetchOrdersPage', () => {
  const base = { accessToken: 'TOK', environment: 'sandbox' as const, since, sleep: async () => {} };

  it('sends the token as a Bearer header and parses the page', async () => {
    const fetchImpl = vi.fn(async () => json(page));
    const res = await fetchOrdersPage({ ...base, fetchImpl: fetchImpl as never });
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ Authorization: 'Bearer TOK' });
    expect(res.orders).toHaveLength(3);
    expect(res.hasMore).toBe(false);
  });

  it('flags orders whose lines do not add up to the item subtotal', async () => {
    const res = await fetchOrdersPage({ ...base, fetchImpl: (async () => json(page)) as never });
    expect(res.inconsistent).toBe(1); // the third fixture order: 30.00 of lines vs 50.00 subtotal
  });

  it('reports more pages when eBay says there are', async () => {
    const res = await fetchOrdersPage({ ...base, limit: 2, fetchImpl: (async () => json({ ...page, total: 5, orders: page.orders.slice(0, 2) })) as never });
    expect(res.hasMore).toBe(true);
  });

  it('puts a time limit on the request and reports a network failure as an eBay problem', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(fetchOrdersPage({ ...base, fetchImpl: fetchImpl as never })).rejects.toMatchObject({ name: 'EbayTradingError', message: "Couldn't reach eBay", retryable: true });
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('treats an account with no orders as an empty page', async () => {
    const res = await fetchOrdersPage({ ...base, fetchImpl: (async () => json({ total: 0 })) as never });
    expect(res).toMatchObject({ orders: [], hasMore: false });
  });

  it.each([401, 403])('asks the seller to reconnect on HTTP %i', async (status) => {
    const err = await fetchOrdersPage({ ...base, fetchImpl: (async () => json({}, status)) as never }).catch((e) => e);
    expect(err).toBeInstanceOf(EbayTradingError);
    expect(err.needsReconnect).toBe(true);
  });

  it('retries once on a 503, then succeeds', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json(page));
    const res = await fetchOrdersPage({ ...base, fetchImpl: fetchImpl as never });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(res.orders).toHaveLength(3);
  });

  it('gives up after a second 503 and marks it retryable, not a reconnect', async () => {
    const err = await fetchOrdersPage({ ...base, fetchImpl: (async () => json({}, 503)) as never }).catch((e) => e);
    expect(err).toMatchObject({ needsReconnect: false, retryable: true });
  });

  it('rejects a body that is not JSON', async () => {
    const err = await fetchOrdersPage({ ...base, fetchImpl: (async () => new Response('<html>', { status: 200 })) as never }).catch((e) => e);
    expect(err).toBeInstanceOf(EbayTradingError);
  });
});
