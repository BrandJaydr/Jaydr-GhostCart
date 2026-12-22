import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { syncEbayOrders as SyncFn } from '@/lib/ebay/sync-orders';
import type { EbaySyncError as SyncErrorClass } from '@/lib/ebay/connection';

type Q = { sql: string; params: unknown[] };
const queries: Q[] = [];
let connection: Record<string, unknown> | undefined;
let pollingRow: Record<string, unknown> | undefined;
let missing = 0;
/** How many of the order rows in the next upsert already exist (updated, not inserted). */
let alreadyThere = 0;

vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) =>
    work({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('FROM marketplace_connections')) return { rowCount: connection ? 1 : 0, rows: connection ? [connection] : [] };
        if (sql.includes('FROM polling_state')) return { rowCount: pollingRow ? 1 : 0, rows: pollingRow ? [pollingRow] : [] };
        if (sql.includes('count(*)')) return { rowCount: 1, rows: [{ n: missing }] };
        if (sql.includes('INSERT INTO ebay_orders')) {
          const n = (params.length - 2) / 14;
          return { rowCount: n, rows: Array.from({ length: n }, (_, i) => ({ inserted: i >= alreadyThere })) };
        }
        return { rowCount: 1, rows: [] };
      },
    })),
}));

const TENANT = '00000000-0000-0000-0000-000000000001';
const page = JSON.parse(readFileSync(path.join(__dirname, '../fixtures/ebay/orders-page.json'), 'utf8'));
const NOW = new Date('2026-12-20T12:00:00.000Z');
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

let encrypt: (s: string) => string;
let syncEbayOrders: typeof SyncFn;
let EbaySyncError: typeof SyncErrorClass;

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = 'ab'.repeat(32);
  ({ encrypt } = await import('@/lib/crypto/encryption'));
  ({ syncEbayOrders } = await import('@/lib/ebay/sync-orders'));
  ({ EbaySyncError } = await import('@/lib/ebay/connection'));
});

beforeEach(() => {
  queries.length = 0;
  pollingRow = undefined;
  missing = 0;
  alreadyThere = 0;
  connection = {
    app_id: 'a', cert_id: 'c', dev_id: 'd', ru_name: 'r',
    access_token: encrypt('ACCESS'), refresh_token: encrypt('REFRESH'),
    token_expires_at: new Date(NOW.getTime() + 3600_000).toISOString(), environment: 'sandbox',
  };
});

const run = (fetchImpl: unknown) => syncEbayOrders(TENANT, { fetchImpl: fetchImpl as never, now: () => NOW, sleep: async () => {} });
const sqls = (needle: string) => queries.filter((q) => q.sql.includes(needle));

describe('syncEbayOrders: what is new', () => {
  it('counts only orders that were not stored before', async () => {
    pollingRow = { last_polled_at: '2026-12-20T10:00:00.000Z' };
    alreadyThere = 1;
    const s = await run(async () => json(page));
    expect(s.orders).toBe(3);
    expect(s.newOrders).toBe(2);
    expect(s.firstRun).toBe(false);
  });

  it('marks the first run, whose orders are history rather than news', async () => {
    const s = await run(async () => json(page));
    expect(s.firstRun).toBe(true);
    expect(s.newOrders).toBe(3);
  });
});

describe('syncEbayOrders', () => {
  it('saves orders and their lines, and reports how many lines still have no cost', async () => {
    missing = 2;
    const fetchImpl = vi.fn(async () => json(page));
    const s = await run(fetchImpl);
    expect(s.orders).toBe(3);
    expect(s.linesWithoutCost).toBe(2);
    expect(sqls('INSERT INTO ebay_orders')).toHaveLength(1);
    expect(sqls('INSERT INTO ebay_order_lines')).toHaveLength(1);
    expect(sqls('INSERT INTO ebay_orders')[0].params).toContain('11-11111-11111');
  });

  it('never stores buyer details', async () => {
    await run(async () => json(page));
    const all = JSON.stringify(queries.map((q) => q.params));
    expect(all).not.toContain('should-never-be-stored');
    expect(all).not.toContain('Private');
  });

  it('asks for the last 90 days on the first run', async () => {
    const fetchImpl = vi.fn(async () => json(page));
    await run(fetchImpl);
    const url = new URL((fetchImpl.mock.calls[0] as unknown as [string])[0]);
    const since = new Date(url.searchParams.get('filter')!.slice('lastmodifieddate:['.length, -3));
    expect(Math.round((NOW.getTime() - since.getTime()) / 86_400_000)).toBe(90);
  });

  it('asks only for changes since the last run, minus an hour of overlap', async () => {
    pollingRow = { last_polled_at: '2026-12-20T10:00:00.000Z' };
    const fetchImpl = vi.fn(async () => json({ total: 0 }));
    await run(fetchImpl);
    const url = new URL((fetchImpl.mock.calls[0] as unknown as [string])[0]);
    expect(url.searchParams.get('filter')).toBe('lastmodifieddate:[2026-12-20T09:00:00.000Z..]');
  });

  it('does not overwrite a supplier cost that was already captured', async () => {
    await run(async () => json(page));
    const sql = sqls('INSERT INTO ebay_order_lines')[0].sql;
    expect(sql).not.toMatch(/unit_cost_cents\s*=\s*EXCLUDED/);
  });

  it('looks up supplier cost by item id or SKU, and only trusts a matching variation or a single-variant product', async () => {
    await run(async () => json(page));
    const sql = sqls('UPDATE ebay_order_lines')[0].sql;
    expect(sql).toContain('d.marketplace_listing_id = l2.item_id');
    expect(sql).toContain('d.sku = l2.sku');
    expect(sql).toContain('product_variants');
    expect(sql).toContain('p.currency = o.currency');
    expect(sql).toContain('unit_cost_cents IS NULL');
  });

  it('moves the "last polled" mark forward only after reading everything', async () => {
    await run(async () => json(page));
    const mark = sqls('INSERT INTO polling_state');
    expect(mark).toHaveLength(1);
    expect(mark[0].params[1]).toEqual(NOW);
  });

  it('follows pages until eBay says there are no more', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ total: 3, next: 'x', orders: page.orders.slice(0, 2) }))
      .mockResolvedValueOnce(json({ total: 3, orders: page.orders.slice(2) }));
    const s = await run(fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(new URL((fetchImpl.mock.calls[1] as unknown as [string])[0]).searchParams.get('offset')).toBe('2');
    expect(s.orders).toBe(3);
  });

  it('warns when item prices do not add up', async () => {
    const s = await run(async () => json(page));
    expect(s.warnings.join(' ')).toMatch(/didn't add up/);
  });

  it('saves nothing and keeps the old mark when eBay is down', async () => {
    const err = await run(async () => json({}, 503)).catch((e) => e);
    expect(err).toBeInstanceOf(EbaySyncError);
    expect(err.kind).toBe('ebay_error');
    expect(sqls('INSERT INTO ebay_orders')).toHaveLength(0);
    expect(sqls('INSERT INTO polling_state')).toHaveLength(0);
  });

  it('flags the connection for reconnect when eBay refuses the token', async () => {
    const err = await run(async () => json({}, 401)).catch((e) => e);
    expect(err.kind).toBe('needs_reconnect');
    expect(sqls('needs_reconnect = true')).toHaveLength(1);
  });

  it('says not connected when there is no connection', async () => {
    connection = undefined;
    expect((await run(async () => json(page)).catch((e) => e)).kind).toBe('not_connected');
  });
});
