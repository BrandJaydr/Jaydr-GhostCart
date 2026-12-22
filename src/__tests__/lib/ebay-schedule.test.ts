import { beforeEach, describe, expect, it, vi } from 'vitest';

type Q = { sql: string; params: unknown[] };
const queries: Q[] = [];
/** Rows the claim upsert returns, by clock. */
let claims: Record<string, { failures: number }[]>;

vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) =>
    work({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        const rows = sql.includes('RETURNING') ? claims[String(params[1])] : [];
        return { rowCount: rows.length, rows };
      },
    }),
  ),
}));

const { backoffMs, claimSeller, recordFailure, recordSuccess } = await import('@/lib/ebay/schedule');

const TENANT = '00000000-0000-0000-0000-000000000001';
const NOW = new Date('2026-12-22T12:00:00.000Z');
const MIN = 60_000;
const inMin = (m: number) => new Date(NOW.getTime() + m * MIN);

beforeEach(() => {
  queries.length = 0;
  claims = { sync_light: [{ failures: 0 }], sync_full: [{ failures: 0 }] };
});

describe('backoffMs', () => {
  it('doubles from 15 minutes and stops at two hours', () => {
    expect([1, 2, 3, 4, 9, 500].map((n) => backoffMs(n) / MIN)).toEqual([15, 30, 60, 120, 120, 120]);
  });
});

describe('claimSeller', () => {
  it('gives up when another run holds the light clock, without looking at the full one', async () => {
    claims.sync_light = [];
    expect(await claimSeller(TENANT, NOW)).toBeNull();
    expect(queries).toHaveLength(1);
  });

  it('is a full sync when the full clock is due too', async () => {
    expect(await claimSeller(TENANT, NOW)).toEqual({ scope: 'full', firstFailure: true });
  });

  it('is a light sync when only the light clock is due', async () => {
    claims.sync_full = [];
    expect(await claimSeller(TENANT, NOW)).toMatchObject({ scope: 'light' });
  });

  it('knows when a failure would not be the first', async () => {
    claims.sync_light = [{ failures: 2 }];
    expect((await claimSeller(TENANT, NOW))?.firstFailure).toBe(false);
    claims = { sync_light: [{ failures: 0 }], sync_full: [{ failures: 1 }] };
    expect((await claimSeller(TENANT, NOW))?.firstFailure).toBe(false);
  });

  it('reads the full clock\'s failures even when that clock is not due', async () => {
    claims.sync_full = [];
    await claimSeller(TENANT, NOW);
    expect(queries.at(-1)?.sql).toMatch(/SELECT failures/);
  });

  it('holds the clock for ten minutes and accepts one due within two', async () => {
    await claimSeller(TENANT, NOW);
    expect(queries[0].params).toEqual([TENANT, 'sync_light', NOW, inMin(10), inMin(2)]);
  });
});

/** What each clock was set to: [clock, next due, failures]. */
const writes = () => queries.map((q) => q.params.slice(1));

describe('recordSuccess', () => {
  it('sets both clocks after a full sync and clears both counters', async () => {
    await recordSuccess(TENANT, 'full', NOW);
    expect(writes()).toEqual([['sync_light', inMin(15)], ['sync_full', inMin(60)]]);
    expect(queries.every((q) => /failures = 0/.test(q.sql))).toBe(true);
  });

  it('sets only the light clock after a light sync', async () => {
    await recordSuccess(TENANT, 'light', NOW);
    expect(writes()).toEqual([['sync_light', inMin(15)]]);
  });
});

describe('recordFailure', () => {
  it('backs off the light clock after a light failure', async () => {
    claims.sync_light = [{ failures: 3 }];
    await recordFailure(TENANT, 'light', NOW);
    expect(writes()).toEqual([['sync_light'], ['sync_light', inMin(60)]]);
  });

  it('backs off the full clock after a full failure and leaves orders due now', async () => {
    claims.sync_full = [{ failures: 1 }];
    await recordFailure(TENANT, 'full', NOW);
    expect(writes()).toEqual([['sync_full'], ['sync_full', inMin(15)], ['sync_light', NOW]]);
  });
});
