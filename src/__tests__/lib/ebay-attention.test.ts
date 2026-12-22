import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) => work({ query })),
}));
const post = vi.fn();
vi.mock('@/lib/notifications/sources/ebay', () => ({ postAttentionNotice: (...a: unknown[]) => post(...a) }));

const { evaluateRule, runAttention } = await import('@/lib/ebay/attention');

const TENANT = '00000000-0000-0000-0000-000000000001';
const NOW = new Date('2026-12-22T12:00:00.000Z');
let matches: { item_id: string; title: string; n: number }[];
let announced: string[];

beforeEach(() => {
  matches = [{ item_id: 'a', title: 'Lamp', n: 12 }, { item_id: 'b', title: 'Mug', n: 6 }];
  announced = ['b', 'a'];
  post.mockReset().mockResolvedValue(undefined);
  query.mockReset().mockImplementation(async (sql: string) => {
    if (/^\s*SELECT/.test(sql)) return { rows: matches };
    if (sql.includes('RETURNING')) return { rows: announced.map((item_id) => ({ item_id })) };
    return { rows: [] };
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

// The SQL itself is checked against real Postgres; these cover what happens around it.
describe('evaluateRule', () => {
  it('returns only newly announced listings, highest number first', async () => {
    announced = ['b', 'a'];
    expect(await evaluateRule(TENANT, 'watched', NOW)).toEqual([
      { itemId: 'a', title: 'Lamp', n: 12 },
      { itemId: 'b', title: 'Mug', n: 6 },
    ]);
    announced = ['b'];
    expect((await evaluateRule(TENANT, 'watched', NOW)).map((i) => i.itemId)).toEqual(['b']);
  });

  it('still clears old announcements when nothing matches', async () => {
    matches = [];
    expect(await evaluateRule(TENANT, 'watched', NOW)).toEqual([]);
    expect(query.mock.calls.some(([sql]) => /SET cleared_at/.test(sql))).toBe(true);
  });
});

describe('runAttention', () => {
  it('posts one notice per rule', async () => {
    await runAttention(TENANT, ['watched', 'selling_fast'], NOW);
    expect(post.mock.calls.map((c) => [c[0], c[1], c[2].length])).toEqual([
      [TENANT, 'watched', 2],
      [TENANT, 'selling_fast', 2],
    ]);
  });

  it('carries on with the next rule when one fails, and never throws', async () => {
    query.mockRejectedValueOnce(new Error('db down'));
    await expect(runAttention(TENANT, ['watched', 'selling_fast'], NOW)).resolves.toBeUndefined();
    expect(post.mock.calls.map((c) => c[1])).toEqual(['selling_fast']);
  });
});
