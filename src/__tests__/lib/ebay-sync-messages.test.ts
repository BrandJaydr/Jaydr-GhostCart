import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { syncEbayMessages as SyncFn } from '@/lib/ebay/sync-messages';
import type { EbaySyncError as SyncErrorClass } from '@/lib/ebay/connection';

type Q = { sql: string; params: unknown[] };
const queries: Q[] = [];
let connection: Record<string, unknown> | undefined;
let pollingRow: Record<string, unknown> | undefined;
/** Message ids already in ebay_messages_seen, like the table's primary key. */
let seen = new Set<string>();

vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) =>
    work({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('FROM marketplace_connections')) return { rowCount: connection ? 1 : 0, rows: connection ? [connection] : [] };
        if (sql.includes('FROM polling_state')) return { rowCount: pollingRow ? 1 : 0, rows: pollingRow ? [pollingRow] : [] };
        if (sql.includes('INSERT INTO ebay_messages_seen')) {
          const ids = params[1] as string[];
          const fresh = [...new Set(ids)].filter((id) => !seen.has(id));
          fresh.forEach((id) => seen.add(id));
          return { rowCount: fresh.length, rows: fresh.map((message_id) => ({ message_id })) };
        }
        return { rowCount: 1, rows: [] };
      },
    })),
}));

const TENANT = '00000000-0000-0000-0000-000000000001';
const xml = readFileSync(path.join(__dirname, '../fixtures/ebay/get-my-messages.xml'), 'utf8');
const NOW = new Date('2026-12-21T09:00:00.000Z');
const xmlResponse = (body = xml, status = 200) => new Response(body, { status });

let encrypt: (s: string) => string;
let syncEbayMessages: typeof SyncFn;
let EbaySyncError: typeof SyncErrorClass;

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = 'ab'.repeat(32);
  ({ encrypt } = await import('@/lib/crypto/encryption'));
  ({ syncEbayMessages } = await import('@/lib/ebay/sync-messages'));
  ({ EbaySyncError } = await import('@/lib/ebay/connection'));
});

beforeEach(() => {
  queries.length = 0;
  pollingRow = undefined;
  seen = new Set();
  connection = {
    app_id: 'a', cert_id: 'c', dev_id: 'd', ru_name: 'r',
    access_token: encrypt('ACCESS'), refresh_token: encrypt('REFRESH'),
    token_expires_at: new Date(NOW.getTime() + 3600_000).toISOString(), environment: 'sandbox',
  };
});

const run = (fetchImpl: unknown) => syncEbayMessages(TENANT, { fetchImpl: fetchImpl as never, now: () => NOW, sleep: async () => {} });
const sqls = (needle: string) => queries.filter((q) => q.sql.includes(needle));
const sentBody = (f: ReturnType<typeof vi.fn>) => String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body);

describe('syncEbayMessages: the first run', () => {
  it('records every header as seen, flags firstRun, and looks back 7 days', async () => {
    const f = vi.fn(async () => xmlResponse());
    const s = await run(f);
    expect(s.firstRun).toBe(true);
    expect(seen).toEqual(new Set(['900000000001', '900000000002', '900000000003']));
    expect(sentBody(f)).toContain('<StartTime>2026-12-14T09:00:00.000Z</StartTime>');
  });

  it('stores the poll time so the next run is incremental', async () => {
    await run(async () => xmlResponse());
    const mark = sqls('INSERT INTO polling_state');
    expect(mark).toHaveLength(1);
    expect(mark[0].sql).toContain("'messages'");
    expect(mark[0].params).toContain(NOW);
  });
});

describe('syncEbayMessages: later runs', () => {
  beforeEach(() => {
    pollingRow = { last_polled_at: '2026-12-21T08:00:00.000Z' };
  });

  it('looks back from the last poll with an hour of overlap', async () => {
    const f = vi.fn(async () => xmlResponse());
    const s = await run(f);
    expect(s.firstRun).toBe(false);
    expect(sentBody(f)).toContain('<StartTime>2026-12-21T07:00:00.000Z</StartTime>');
  });

  it('counts unread messages it has not announced before', async () => {
    seen = new Set(['900000000001']); // 1 already announced; 2 is read; 3 is new and unread
    const s = await run(async () => xmlResponse());
    expect(s.newMessages).toBe(1);
  });

  it('never counts a message that is already read', async () => {
    const s = await run(async () => xmlResponse());
    // 1 and 3 are unread and new; 2 is read, so it is recorded but not counted
    expect(s.newMessages).toBe(2);
    expect(seen.has('900000000002')).toBe(true);
  });

  it('counts nothing the second time the same headers come back', async () => {
    await run(async () => xmlResponse());
    const again = await run(async () => xmlResponse());
    expect(again.newMessages).toBe(0);
  });

  it('counts a repeated id once', async () => {
    const twice = xml.replace('</Messages>', xml.match(/<Message>[\s\S]*?<\/Message>/)![0] + '</Messages>');
    const s = await run(async () => xmlResponse(twice));
    expect(s.newMessages).toBe(2);
  });

  it('does not move the poll time forward when eBay could not be read', async () => {
    await expect(run(async () => xmlResponse('', 503))).rejects.toBeInstanceOf(EbaySyncError);
    expect(sqls('INSERT INTO polling_state')).toHaveLength(0);
    expect(sqls('INSERT INTO ebay_messages_seen')).toHaveLength(0);
  });

  it('returns nothing new and still marks the poll for an empty inbox', async () => {
    const empty = '<GetMyMessagesResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack></GetMyMessagesResponse>';
    const s = await run(async () => xmlResponse(empty));
    expect(s).toMatchObject({ newMessages: 0, firstRun: false });
    expect(sqls('INSERT INTO polling_state')).toHaveLength(1);
  });
});

describe('syncEbayMessages: eBay problems', () => {
  it('asks to reconnect when eBay rejects the token', async () => {
    const err = await run(async () => xmlResponse('', 401)).catch((e) => e);
    expect(err).toBeInstanceOf(EbaySyncError);
    expect(err.kind).toBe('needs_reconnect');
    expect(sqls('SET needs_reconnect = true')).toHaveLength(1);
  });

  it('turns an eBay failure ack into an ebay_error', async () => {
    const failure =
      '<GetMyMessagesResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Failure</Ack><Errors><LongMessage>Call limit reached</LongMessage><ErrorCode>218050</ErrorCode><SeverityCode>Error</SeverityCode></Errors></GetMyMessagesResponse>';
    const err = await run(async () => xmlResponse(failure)).catch((e) => e);
    expect(err.kind).toBe('ebay_error');
    expect(err.message).toContain('218050');
  });

  it('is not_connected without an eBay account', async () => {
    connection = undefined;
    await expect(run(async () => xmlResponse())).rejects.toMatchObject({ kind: 'not_connected' });
  });
});

describe('what is stored', () => {
  it('writes only ids to the database, never a sender or a subject', async () => {
    await run(async () => xmlResponse());
    const written = JSON.stringify(queries.map((q) => q.params));
    expect(written).not.toMatch(/secret|buyer|subject|parcel/i);
  });
});
