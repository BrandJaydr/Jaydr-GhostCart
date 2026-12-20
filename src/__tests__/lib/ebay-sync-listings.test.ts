import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { syncEbayListings as SyncFn } from '@/lib/ebay/sync-listings';
import type { EbaySyncError as SyncErrorClass } from '@/lib/ebay/connection';
import path from 'node:path';

type Q = { sql: string; params: unknown[] };
const queries: Q[] = [];
let connection: Record<string, unknown> | undefined;

vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) =>
    work({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('FROM marketplace_connections')) {
          return { rowCount: connection ? 1 : 0, rows: connection ? [connection] : [] };
        }
        if (sql.includes("SET status = 'ended'")) return { rowCount: 2, rows: [] };
        if (sql.includes('d.marketplace_listing_id = e.item_id')) return { rowCount: 1, rows: [] };
        if (sql.includes('d.sku = e.sku')) return { rowCount: 3, rows: [] };
        return { rowCount: 1, rows: [] };
      },
    })),
}));

const TENANT = '00000000-0000-0000-0000-000000000001';
const fx = (name: string) => readFileSync(path.join(__dirname, '../fixtures/ebay', name), 'utf8');

let encrypt: (s: string) => string;
let decrypt: (s: string) => string;
let syncEbayListings: typeof SyncFn;
let EbaySyncError: typeof SyncErrorClass;

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = 'ab'.repeat(32);
  ({ encrypt, decrypt } = await import('@/lib/crypto/encryption'));
  ({ syncEbayListings } = await import('@/lib/ebay/sync-listings'));
  ({ EbaySyncError } = await import('@/lib/ebay/connection'));
});

const inFuture = () => new Date(Date.now() + 3600_000).toISOString();

beforeEach(() => {
  queries.length = 0;
  delete process.env.EBAY_TRADING_URL; // test-only override must not leak in from the shell
  connection = {
    app_id: 'app', cert_id: 'cert', dev_id: 'dev', ru_name: 'ru',
    access_token: encrypt('ACCESS'), refresh_token: encrypt('REFRESH'),
    token_expires_at: inFuture(), environment: 'sandbox',
  };
});

/** Fake eBay: answers by the list asked for in the request body, and the page number. */
function fakeEbay(responses: Partial<Record<'active' | 'sold' | 'unsold', string | string[] | Error>>) {
  const calls: { list: string; page: number }[] = [];
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = String(init?.body);
    const list = /<(Active|Sold|Unsold)List>/.exec(body)![1].toLowerCase() as 'active' | 'sold' | 'unsold';
    const page = Number(/<PageNumber>(\d+)</.exec(body)![1]);
    calls.push({ list, page });
    const r = responses[list];
    if (r instanceof Error) throw r;
    const xml = Array.isArray(r) ? r[page - 1] : r;
    return new Response(xml ?? '<R><Ack>Success</Ack></R>', { status: 200 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

const upserts = () => queries.filter((q) => q.sql.startsWith('INSERT INTO ebay_listings'));
const itemIdsOf = (q: Q) => q.params.filter((p, i) => typeof p === 'string' && /^1100000000\d\d$/.test(p as string) && i >= 2);

describe('syncEbayListings', () => {
  it('reads all three lists, pages through the active list, and upserts everything once', async () => {
    const { fetchImpl, calls } = fakeEbay({
      active: [fx('my-ebay-selling-active.xml'), fx('my-ebay-selling-active.xml')],
      sold: fx('my-ebay-selling-sold.xml'),
      unsold: fx('my-ebay-selling-unsold.xml'),
    });
    const summary = await syncEbayListings(TENANT, { fetchImpl });

    expect(calls.map((c) => `${c.list}:${c.page}`)).toEqual(['active:1', 'active:2', 'sold:1', 'unsold:1']);
    // Page 2 repeats page 1 here, so the counts are 6 returned (3 distinct).
    expect(summary).toMatchObject({ active: 6, sold: 2, unsold: 1, ended: 2, linked: 4, partial: false, warnings: [] });

    expect(upserts()).toHaveLength(1);
    const q = upserts()[0];
    expect(q.sql).toContain('ON CONFLICT (tenant_id, item_id) DO UPDATE');
    expect(itemIdsOf(q).sort()).toEqual(
      ['110000000001', '110000000002', '110000000003', '110000000009', '110000000010', '110000000020'],
    );
    expect(q.params[0]).toBe(TENANT);
  });

  it('gives an item in several lists its most current status (active over sold over unsold)', async () => {
    const soldSameAsActive = fx('my-ebay-selling-sold.xml').replace('110000000009', '110000000001');
    const { fetchImpl } = fakeEbay({
      active: fx('my-ebay-selling-active.xml'),
      sold: soldSameAsActive,
      unsold: fx('my-ebay-selling-unsold.xml').replace('110000000020', '110000000001'),
    });
    await syncEbayListings(TENANT, { fetchImpl });
    const params = upserts()[0].params;
    const at = params.indexOf('110000000001');
    // Row layout: item_id, sku, title, status…
    expect(params[at + 3]).toBe('active');
    expect(params.filter((p) => p === '110000000001')).toHaveLength(1);
  });

  it('marks stale active items ended, links drafts by item id then SKU, and records the sync', async () => {
    const { fetchImpl } = fakeEbay({ active: fx('my-ebay-selling-active.xml').replace('<TotalNumberOfPages>2<', '<TotalNumberOfPages>1<') });
    const now = new Date('2026-12-20T10:00:00Z');
    connection!.token_expires_at = new Date(now.getTime() + 3600_000).toISOString();
    await syncEbayListings(TENANT, { fetchImpl, now: () => now });

    const ended = queries.find((q) => q.sql.includes("SET status = 'ended'"))!;
    expect(ended.sql).toContain("status = 'active' AND synced_at < $2");
    expect(ended.params).toEqual([TENANT, now]);
    expect(queries.some((q) => q.sql.includes('d.marketplace_listing_id = e.item_id'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('d.sku = e.sku') && q.sql.includes("d.marketplace = 'ebay'"))).toBe(true);

    const status = queries.find((q) => q.sql.includes('SET last_sync_at'))!;
    expect(status.sql).toContain('needs_reconnect = false');
    expect(status.params).toEqual([TENANT, now, null]);
  });

  it('keeps a good active list when sold fails, and says so', async () => {
    const { fetchImpl } = fakeEbay({
      active: fx('my-ebay-selling-active.xml').replace('<TotalNumberOfPages>2<', '<TotalNumberOfPages>1<'),
      sold: fx('failure-rate-limit.xml'),
      unsold: fx('my-ebay-selling-unsold.xml'),
    });
    const summary = await syncEbayListings(TENANT, { fetchImpl });
    expect(summary.partial).toBe(true);
    expect(summary.warnings[0]).toMatch(/sold listings/);
    expect(summary).toMatchObject({ active: 3, sold: 0, unsold: 1 });
    expect(upserts()).toHaveLength(1);
    const status = queries.find((q) => q.sql.includes('SET last_sync_at'))!;
    expect(String(status.params[2])).toMatch(/sold listings/);
  });

  it('writes nothing and records the error when the active list fails', async () => {
    const { fetchImpl } = fakeEbay({ active: fx('failure-rate-limit.xml') });
    await expect(syncEbayListings(TENANT, { fetchImpl })).rejects.toMatchObject({ kind: 'ebay_error' });
    expect(upserts()).toHaveLength(0);
    expect(queries.some((q) => q.sql.includes('SET last_sync_error = $2'))).toBe(true);
  });

  it('flags the connection when eBay rejects the token, and stops', async () => {
    const { fetchImpl, calls } = fakeEbay({ active: fx('failure-auth.xml') });
    await expect(syncEbayListings(TENANT, { fetchImpl })).rejects.toMatchObject({ kind: 'needs_reconnect' });
    expect(calls).toHaveLength(1);
    expect(upserts()).toHaveLength(0);
    expect(queries.some((q) => q.sql.includes('SET needs_reconnect = true'))).toBe(true);
  });

  it('also stops when the token is rejected on the sold list', async () => {
    const { fetchImpl } = fakeEbay({
      active: fx('my-ebay-selling-active.xml').replace('<TotalNumberOfPages>2<', '<TotalNumberOfPages>1<'),
      sold: fx('failure-auth.xml'),
    });
    await expect(syncEbayListings(TENANT, { fetchImpl })).rejects.toMatchObject({ kind: 'needs_reconnect' });
    expect(upserts()).toHaveLength(0);
  });

  it('does not mark anything ended when the active list was cut off at the page cap', async () => {
    const page = fx('my-ebay-selling-active.xml').replace('<TotalNumberOfPages>2<', '<TotalNumberOfPages>51<');
    const { fetchImpl, calls } = fakeEbay({ active: Array(60).fill(page) });
    const summary = await syncEbayListings(TENANT, { fetchImpl });
    expect(calls.filter((c) => c.list === 'active')).toHaveLength(50);
    expect(summary.ended).toBe(0);
    expect(queries.some((q) => q.sql.includes("SET status = 'ended'"))).toBe(false);
    expect(summary.warnings.join(' ')).toMatch(/nothing was marked ended/);
  });

  it('splits big syncs into several inserts', async () => {
    const items = Array.from({ length: 250 }, (_, i) => `<Item><ItemID>${200000 + i}</ItemID><Title>T${i}</Title></Item>`).join('');
    const xml = `<R><Ack>Success</Ack><ActiveList><ItemArray>${items}</ItemArray></ActiveList></R>`;
    const { fetchImpl } = fakeEbay({ active: xml });
    await syncEbayListings(TENANT, { fetchImpl });
    expect(upserts()).toHaveLength(3); // 100 + 100 + 50
  });

  it('sends the saved access token to the sandbox host', async () => {
    const { fetchImpl } = fakeEbay({ active: '<R><Ack>Success</Ack></R>' });
    await syncEbayListings(TENANT, { fetchImpl });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('sandbox.ebay.com');
    expect((init.headers as Record<string, string>)['X-EBAY-API-IAF-TOKEN']).toBe('ACCESS');
  });
});

describe('getEbayAccess', () => {
  it('says so when no eBay account is connected', async () => {
    connection = undefined;
    const { fetchImpl } = fakeEbay({});
    await expect(syncEbayListings(TENANT, { fetchImpl })).rejects.toMatchObject({ kind: 'not_connected' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refreshes an expiring token and saves the new ones encrypted', async () => {
    connection!.token_expires_at = new Date(Date.now() + 60_000).toISOString(); // inside the 5-minute buffer
    const refreshToken = vi.fn(async () => ({ accessToken: 'NEW_ACCESS', refreshToken: 'NEW_REFRESH', expiresAt: new Date(Date.now() + 7200_000) }));
    const { fetchImpl } = fakeEbay({ active: '<R><Ack>Success</Ack></R>' });
    await syncEbayListings(TENANT, { fetchImpl, refreshToken });

    expect(refreshToken).toHaveBeenCalledWith(expect.objectContaining({ appId: 'app', certId: 'cert', environment: 'sandbox' }), 'REFRESH');
    const save = queries.find((q) => q.sql.includes('SET access_token = $2'))!;
    expect(save.params[1]).not.toBe('NEW_ACCESS');
    expect(decrypt(save.params[1] as string)).toBe('NEW_ACCESS');
    expect(decrypt(save.params[2] as string)).toBe('NEW_REFRESH');
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-EBAY-API-IAF-TOKEN']).toBe('NEW_ACCESS');
  });

  it('asks the seller to reconnect when eBay revokes the refresh token', async () => {
    connection!.token_expires_at = new Date(Date.now() - 1000).toISOString();
    const refreshToken = vi.fn(async () => { throw new Error('Failed to refresh token: {"error":"invalid_grant"}'); });
    const { fetchImpl } = fakeEbay({});
    await expect(syncEbayListings(TENANT, { fetchImpl, refreshToken })).rejects.toMatchObject({ kind: 'needs_reconnect' });
    expect(queries.some((q) => q.sql.includes('SET needs_reconnect = true'))).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports other refresh failures as an eBay error, not a reconnect', async () => {
    connection!.token_expires_at = new Date(Date.now() - 1000).toISOString();
    const refreshToken = vi.fn(async () => { throw new Error('socket hang up'); });
    const { fetchImpl } = fakeEbay({});
    await expect(syncEbayListings(TENANT, { fetchImpl, refreshToken })).rejects.toMatchObject({ kind: 'ebay_error' });
    expect(queries.some((q) => q.sql.includes('SET needs_reconnect = true'))).toBe(false);
  });

  it('needs a reconnect when the stored tokens cannot be decrypted', async () => {
    connection!.access_token = 'not-an-encrypted-value';
    const { fetchImpl } = fakeEbay({});
    await expect(syncEbayListings(TENANT, { fetchImpl })).rejects.toBeInstanceOf(EbaySyncError);
    expect(queries.some((q) => q.sql.includes('SET needs_reconnect = true'))).toBe(true);
  });
});
