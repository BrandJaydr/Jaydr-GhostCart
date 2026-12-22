import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  EbayTradingError,
  addIsoDuration,
  buildGetMyeBaySellingRequest,
  fetchSellingPage,
  parseGetMyeBaySelling,
  tradingUrl,
} from '@/lib/adapters/ebay/trading';

const fx = (name: string) => readFileSync(path.join(__dirname, '../fixtures/ebay', name), 'utf8');

afterEach(() => {
  delete process.env.EBAY_TRADING_URL;
});

describe('buildGetMyeBaySellingRequest', () => {
  it('asks for one list, one page, and nothing else', () => {
    const xml = buildGetMyeBaySellingRequest('active', 3);
    expect(xml).toContain('<GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents">');
    expect(xml).toContain('<ActiveList><Include>true</Include><Pagination><EntriesPerPage>200</EntriesPerPage><PageNumber>3</PageNumber></Pagination></ActiveList>');
    expect(xml).not.toContain('SoldList');
    expect(xml).not.toContain('DurationInDays');
  });

  it('limits sold and unsold to the last 60 days', () => {
    expect(buildGetMyeBaySellingRequest('sold', 1)).toContain('<SoldList><Include>true</Include><DurationInDays>60</DurationInDays>');
    expect(buildGetMyeBaySellingRequest('unsold', 1)).toContain('<UnsoldList><Include>true</Include><DurationInDays>60</DurationInDays>');
  });
});

describe('parseGetMyeBaySelling: active', () => {
  const page = parseGetMyeBaySelling(fx('my-ebay-selling-active.xml'), 'active');

  it('reads pagination', () => {
    expect(page.totalPages).toBe(2);
    expect(page.totalEntries).toBe(5);
    expect(page.items).toHaveLength(3);
  });

  it('reads a fixed-price listing with watchers and offers', () => {
    expect(page.items[0]).toEqual({
      itemId: '110000000001',
      sku: 'GC-44d121e5',
      title: "Women's Shoulder Bag & Crossbody, Leather Look",
      status: 'active',
      listingType: 'FixedPriceItem',
      viewUrl: 'https://www.ebay.com/itm/110000000001',
      imageUrl: 'https://i.ebayimg.com/images/g/aaa/s-l140.jpg',
      priceCents: 2499,
      currency: 'USD',
      quantityAvailable: 3,
      quantitySold: 2,
      watchCount: 14,
      bidCount: 0,
      bestOfferCount: 2,
      startTime: '2026-12-01T08:00:00.000Z',
      endTime: '2027-01-30T08:00:00.000Z',
    });
  });

  it('reads an auction in another currency', () => {
    expect(page.items[1]).toMatchObject({ listingType: 'Chinese', priceCents: 12050, currency: 'GBP', bidCount: 7, watchCount: 31, sku: null, imageUrl: null });
  });

  it('defaults missing counts, derives availability and keeps CDATA titles', () => {
    expect(page.items[2]).toMatchObject({ title: 'Cable <USB-C> 2m', priceCents: 450, watchCount: 0, bestOfferCount: 0, quantitySold: 0, quantityAvailable: 10, endTime: null });
  });
});

describe('parseGetMyeBaySelling: sold and unsold', () => {
  it('reads sold transactions (bare and inside an Order) and merges repeat sales of one item', () => {
    const page = parseGetMyeBaySelling(fx('my-ebay-selling-sold.xml'), 'sold');
    expect(page.items.map((i) => i.itemId)).toEqual(['110000000009', '110000000010']);
    expect(page.items[0]).toMatchObject({ status: 'sold', priceCents: 1299, quantitySold: 1, sku: 'GC-aaaa1111' });
    // No SellingStatus on the item: price comes from the transaction; the larger sale count wins.
    expect(page.items[1]).toMatchObject({ status: 'sold', priceCents: 3000, quantitySold: 2, title: 'Wallet' });
  });

  it('reads unsold items and accepts a Warning ack', () => {
    const page = parseGetMyeBaySelling(fx('my-ebay-selling-unsold.xml'), 'unsold');
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ itemId: '110000000020', status: 'unsold', priceCents: 1900 });
  });

  it('treats a response with no list as empty', () => {
    const page = parseGetMyeBaySelling('<R><Ack>Success</Ack></R>', 'active');
    expect(page).toMatchObject({ items: [], totalPages: 1, totalEntries: 0 });
  });

  it('skips items without an id', () => {
    const page = parseGetMyeBaySelling('<R><Ack>Success</Ack><ActiveList><ItemArray><Item><Title>x</Title></Item></ItemArray></ActiveList></R>', 'active');
    expect(page.items).toEqual([]);
  });
});

describe('parseGetMyeBaySelling: failures', () => {
  it('maps an invalid token to needsReconnect', () => {
    try {
      parseGetMyeBaySelling(fx('failure-auth.xml'), 'active');
      expect.unreachable();
    } catch (e) {
      const err = e as EbayTradingError;
      expect(err).toBeInstanceOf(EbayTradingError);
      expect(err.code).toBe('931');
      expect(err.needsReconnect).toBe(true);
      expect(err.retryable).toBe(false);
      expect(err.message).toContain('Validation of the authentication token');
    }
  });

  it('marks the call limit as retryable, not a reconnect', () => {
    try {
      parseGetMyeBaySelling(fx('failure-rate-limit.xml'), 'active');
      expect.unreachable();
    } catch (e) {
      const err = e as EbayTradingError;
      expect(err.code).toBe('218050');
      expect(err.retryable).toBe(true);
      expect(err.needsReconnect).toBe(false);
    }
  });

  it('turns unreadable XML into a retryable error', () => {
    expect(() => parseGetMyeBaySelling('<html>Bad gateway', 'active')).toThrow(EbayTradingError);
  });
});

describe('fetchSellingPage', () => {
  const ok = (body: string, status = 200) => new Response(body, { status });

  it('posts the request with the OAuth token and the right call headers', async () => {
    const fetchImpl = vi.fn(async () => ok(fx('my-ebay-selling-active.xml')));
    const page = await fetchSellingPage({ accessToken: 'tok', environment: 'sandbox', list: 'active', page: 2, fetchImpl });
    expect(page.page).toBe(2);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.sandbox.ebay.com/ws/api.dll');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'X-EBAY-API-CALL-NAME': 'GetMyeBaySelling',
      'X-EBAY-API-COMPATIBILITY-LEVEL': '1193',
      'X-EBAY-API-IAF-TOKEN': 'tok',
      'X-EBAY-API-SITEID': '0',
    });
    expect(init.body).toContain('<PageNumber>2</PageNumber>');
  });

  it('uses the production host and honours EBAY_TRADING_URL', () => {
    expect(tradingUrl('production')).toBe('https://api.ebay.com/ws/api.dll');
    process.env.EBAY_TRADING_URL = 'http://127.0.0.1:9/ws';
    expect(tradingUrl('production')).toBe('http://127.0.0.1:9/ws');
  });

  it('treats HTTP 401 as a reconnect', async () => {
    const fetchImpl = vi.fn(async () => ok('', 401));
    await expect(fetchSellingPage({ accessToken: 't', environment: 'production', list: 'active', page: 1, fetchImpl })).rejects.toMatchObject({ needsReconnect: true });
  });

  it('retries once on a 503, then succeeds', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(ok('', 503)).mockResolvedValueOnce(ok(fx('my-ebay-selling-unsold.xml')));
    const sleep = vi.fn(async () => undefined);
    const page = await fetchSellingPage({ accessToken: 't', environment: 'sandbox', list: 'unsold', page: 1, fetchImpl, sleep });
    expect(page.items).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it('puts a time limit on the request and reports a network failure as an eBay problem', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(
      fetchSellingPage({ accessToken: 't', environment: 'sandbox', list: 'active', page: 1, fetchImpl }),
    ).rejects.toMatchObject({ name: 'EbayTradingError', message: "Couldn't reach eBay", retryable: true, needsReconnect: false });
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('reports an answer that stops halfway as an eBay problem', async () => {
    const cut = { status: 200, text: async () => { throw new DOMException('timed out', 'TimeoutError'); } };
    await expect(
      fetchSellingPage({ accessToken: 't', environment: 'sandbox', list: 'active', page: 1, fetchImpl: (async () => cut) as never }),
    ).rejects.toMatchObject({ name: 'EbayTradingError', retryable: true });
  });

  it('gives up after a second 503 with a retryable error', async () => {
    const fetchImpl = vi.fn(async () => ok('', 503));
    await expect(
      fetchSellingPage({ accessToken: 't', environment: 'sandbox', list: 'active', page: 1, fetchImpl, sleep: async () => undefined }),
    ).rejects.toMatchObject({ retryable: true, needsReconnect: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

// Recorded from eBay's sandbox (GetMyeBaySelling, compatibility level 1193).
describe('parseGetMyeBaySelling: recorded from the eBay sandbox', () => {
  const page = parseGetMyeBaySelling(fx('real-sandbox-active.xml'), 'active');

  it('reads the three listings', () => {
    expect(page.totalEntries).toBe(3);
    expect(page.items.map((i) => i.sku).sort()).toEqual(['GC-TEST-0001', 'GC-TEST-0002', 'GC-TEST-0003']);
  });

  it('treats fields eBay omits when zero (watchers, bids, offers, sold) as 0', () => {
    for (const i of page.items) {
      expect([i.watchCount, i.bidCount, i.bestOfferCount, i.quantitySold]).toEqual([0, 0, 0, 0]);
    }
  });

  it('derives the end time of an auction from TimeLeft, since eBay sends no EndTime', () => {
    const auction = page.items.find((i) => i.listingType === 'Chinese')!;
    // response Timestamp + P6DT23H59M13S
    expect(auction.endTime).not.toBeNull();
    const days = (Date.parse(auction.endTime!) - Date.parse(auction.startTime!)) / 86400000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
  });

  it('leaves the end time empty for a good-til-cancelled listing', () => {
    expect(page.items.find((i) => i.sku === 'GC-TEST-0001')!.endTime).toBeNull();
  });

  it('reads an account with nothing sold as an empty page', () => {
    const empty = parseGetMyeBaySelling(fx('real-sandbox-sold-empty.xml'), 'sold');
    expect(empty.items).toEqual([]);
  });
});

describe('addIsoDuration', () => {
  it('adds days, hours, minutes and seconds', () => {
    expect(addIsoDuration('2026-12-20T00:00:00.000Z', 'P1DT2H3M4S')).toBe('2026-12-21T02:03:04.000Z');
    expect(addIsoDuration('2026-12-20T00:00:00.000Z', 'PT30M')).toBe('2026-12-20T00:30:00.000Z');
  });
  it('returns null when either side is missing or unreadable', () => {
    expect(addIsoDuration(undefined, 'P1D')).toBeNull();
    expect(addIsoDuration('2026-12-20T00:00:00.000Z', 'soon')).toBeNull();
  });
});
