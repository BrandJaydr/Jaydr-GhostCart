import { beforeEach, describe, expect, it, vi } from 'vitest';

type Q = { sql: string; params: unknown[] };
const queries: Q[] = [];
let users: { id: string; channels: Record<string, unknown> | null }[] = [];
let existingGroup: { id: string; group_count: number; pushed_at: string | null } | null = null;
let failWith: Error | null = null;

vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) =>
    work({
      query: async (sql: string, params: unknown[] = []) => {
        if (failWith) throw failWith;
        queries.push({ sql, params });
        if (sql.includes('FROM users')) return { rowCount: users.length, rows: users };
        if (sql.includes('FROM notifications') && sql.includes('group_key')) {
          return { rowCount: existingGroup ? 1 : 0, rows: existingGroup ? [existingGroup] : [] };
        }
        if (sql.startsWith('INSERT INTO notifications')) return { rowCount: 1, rows: [{ id: `n-${queries.length}`, pushed_at: null }] };
        return { rowCount: 1, rows: [] };
      },
    })),
}));

const { createNotice } = await import('@/lib/notifications/create');

const TENANT = '00000000-0000-0000-0000-000000000001';
const base = { tenantId: TENANT, type: 'order' as const, source: 'ebay' as const, title: 'New eBay order' };
const inserts = () => queries.filter((q) => q.sql.startsWith('INSERT INTO notifications'));
const updates = () => queries.filter((q) => q.sql.startsWith('UPDATE notifications'));

beforeEach(() => {
  queries.length = 0;
  users = [{ id: 'u1', channels: null }, { id: 'u2', channels: null }];
  existingGroup = null;
  failWith = null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('createNotice', () => {
  it('creates one row per user in the workspace', async () => {
    const rows = await createNotice(base);
    expect(inserts()).toHaveLength(2);
    expect(rows.map((r) => r.userId)).toEqual(['u1', 'u2']);
  });

  it('creates a single row when a user is named', async () => {
    users = [{ id: 'u1', channels: null }];
    await createNotice({ ...base, userId: 'u1' });
    expect(inserts()).toHaveLength(1);
    const userQuery = queries.find((q) => q.sql.includes('FROM users'))!;
    expect(userQuery.params).toContain('u1');
  });

  it('updates an unread grouped notice instead of adding a row', async () => {
    users = [{ id: 'u1', channels: null }];
    existingGroup = { id: 'g1', group_count: 2, pushed_at: null };
    const rows = await createNotice({
      ...base,
      groupKey: 'ebay-orders',
      count: 1,
      groupTitle: (n) => `${n} new eBay orders`,
    });
    expect(inserts()).toHaveLength(0);
    expect(updates()).toHaveLength(1);
    expect(updates()[0].params).toContain('3 new eBay orders');
    expect(rows[0]).toMatchObject({ id: 'g1', isRegroup: true });
  });

  it('puts a regrouped notice back in line for email and WhatsApp, so the new ones are not lost', async () => {
    users = [{ id: 'u1', channels: null }];
    existingGroup = { id: 'g1', group_count: 1, pushed_at: null };
    await createNotice({ ...base, groupKey: 'ebay-orders', count: 1, groupTitle: (n) => `${n} new eBay orders` });
    const sql = updates()[0].sql;
    expect(sql).toMatch(/emailed_at\s*=\s*NULL/);
    expect(sql).toMatch(/whatsapp_at\s*=\s*NULL/);
  });

  it('adds the batch size to a group, and titles a new grouped row for its count', async () => {
    users = [{ id: 'u1', channels: null }];
    existingGroup = { id: 'g1', group_count: 1, pushed_at: null };
    await createNotice({ ...base, groupKey: 'k', count: 4, groupTitle: (n) => `${n} new eBay orders` });
    expect(updates()[0].params).toContain('5 new eBay orders');

    queries.length = 0;
    existingGroup = null;
    await createNotice({ ...base, groupKey: 'k', count: 3, groupTitle: (n) => `${n} new eBay orders` });
    expect(inserts()[0].params).toContain('3 new eBay orders');
  });

  it('skips a user who turned in-app off for the type, but never for sync', async () => {
    users = [{ id: 'u1', channels: { order: { inapp: false }, sync: { inapp: false } } }];
    expect(await createNotice(base)).toHaveLength(0);
    expect(await createNotice({ ...base, type: 'sync' })).toHaveLength(1);
  });

  it('never throws when the database fails', async () => {
    failWith = new Error('connection refused');
    await expect(createNotice(base)).resolves.toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });

  it('cuts long titles and bodies', async () => {
    users = [{ id: 'u1', channels: null }];
    await createNotice({ ...base, title: 'x'.repeat(400), body: 'y'.repeat(900) });
    const params = inserts()[0].params as string[];
    expect(params.find((p) => typeof p === 'string' && p.startsWith('xxx'))!).toHaveLength(160);
    expect(params.find((p) => typeof p === 'string' && p.startsWith('yyy'))!).toHaveLength(500);
  });

  it('hands the created rows to afterCreate, and survives it throwing', async () => {
    users = [{ id: 'u1', channels: null }];
    const seen = vi.fn(async () => undefined);
    await createNotice(base, { afterCreate: seen });
    expect(seen).toHaveBeenCalledWith([expect.objectContaining({ userId: 'u1', title: 'New eBay order' })]);
    const boom = vi.fn(async () => {
      throw new Error('push down');
    });
    await expect(createNotice(base, { afterCreate: boom })).resolves.toHaveLength(1);
  });
});
