import { beforeEach, describe, expect, it, vi } from 'vitest';

const dbQuery = vi.fn();
vi.mock('@/lib/db/index', () => ({ db: { query: (...a: unknown[]) => dbQuery(...a) } }));
const claim = vi.fn();
const success = vi.fn();
const failure = vi.fn();
vi.mock('@/lib/ebay/schedule', () => ({
  claimSeller: (...a: unknown[]) => claim(...a),
  recordSuccess: (...a: unknown[]) => success(...a),
  recordFailure: (...a: unknown[]) => failure(...a),
}));
const full = vi.fn();
const light = vi.fn();
vi.mock('@/lib/ebay/sync-account', () => ({
  syncEbayAccount: (...a: unknown[]) => full(...a),
  syncEbayActivity: (...a: unknown[]) => light(...a),
}));
const postFailure = vi.fn();
vi.mock('@/lib/notifications/sources/ebay', () => ({ postSyncFailureNotice: (...a: unknown[]) => postFailure(...a) }));

const { runDueEbaySyncs } = await import('@/lib/ebay/run-due');
const { EbaySyncError } = await import('@/lib/ebay/connection');

const NOW = new Date('2026-12-22T12:00:00.000Z');
const OK = { orders: { synced: 1, linesWithoutCost: 0 }, warnings: [], needsReconnect: false, ebayError: null };
const DOWN = { ...OK, orders: null, ebayError: 'eBay is down' };
const due = (...ids: string[]) => dbQuery.mockResolvedValue({ rows: ids.map((tenant_id) => ({ tenant_id })) });
const run = (o: object = {}) => runDueEbaySyncs({ now: () => NOW, ...o });

beforeEach(() => {
  for (const m of [dbQuery, claim, success, failure, full, light, postFailure]) m.mockReset().mockResolvedValue(undefined);
  due('a');
  claim.mockResolvedValue({ scope: 'light', firstFailure: true });
  light.mockResolvedValue(OK);
  full.mockResolvedValue(OK);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('runDueEbaySyncs', () => {
  it('runs the claimed scope and records it', async () => {
    due('a', 'b');
    claim.mockResolvedValueOnce({ scope: 'light', firstFailure: true }).mockResolvedValueOnce({ scope: 'full', firstFailure: true });
    expect(await run()).toEqual({ due: 2, synced: 2, failed: 0, skipped: 0 });
    expect(light.mock.calls.map((c) => c[0])).toEqual(['a']);
    expect(full.mock.calls.map((c) => c[0])).toEqual(['b']);
    expect(success.mock.calls).toEqual([['a', 'light', NOW], ['b', 'full', NOW]]);
  });

  it('skips a seller another run has claimed', async () => {
    claim.mockResolvedValue(null);
    expect(await run()).toEqual({ due: 1, synced: 0, failed: 0, skipped: 1 });
    expect(light).not.toHaveBeenCalled();
  });

  it('backs off when eBay fails, telling the seller only the first time', async () => {
    light.mockResolvedValue(DOWN);
    expect(await run()).toMatchObject({ failed: 1, synced: 0 });
    expect(failure.mock.calls).toEqual([['a', 'light', NOW]]);
    expect(success).not.toHaveBeenCalled();
    expect(postFailure.mock.calls).toEqual([['a', 'eBay is down']]);

    claim.mockResolvedValue({ scope: 'light', firstFailure: false });
    await run();
    expect(postFailure).toHaveBeenCalledTimes(1);
  });

  it('backs off a failed full sync and passes on whether to post about it', async () => {
    claim.mockResolvedValue({ scope: 'full', firstFailure: false });
    full.mockRejectedValue(new EbaySyncError('down', 'ebay_error'));
    expect(await run()).toMatchObject({ failed: 1 });
    expect(full.mock.calls[0][2]).toEqual({ notifyFailure: false });
    expect(failure.mock.calls).toEqual([['a', 'full', NOW]]);
    expect(postFailure).not.toHaveBeenCalled();
  });

  it('keeps a good listings read when only orders failed', async () => {
    claim.mockResolvedValue({ scope: 'full', firstFailure: true });
    full.mockResolvedValue(DOWN);
    await run();
    expect(success.mock.calls).toEqual([['a', 'full', NOW]]);
    expect(failure.mock.calls).toEqual([['a', 'light', NOW]]);
    expect(success.mock.invocationCallOrder[0]).toBeLessThan(failure.mock.invocationCallOrder[0]);
    expect(postFailure).toHaveBeenCalledTimes(1);
  });

  it('records nothing when the seller has to reconnect or has disconnected', async () => {
    light.mockResolvedValue({ ...DOWN, ebayError: null, needsReconnect: true });
    await run();
    claim.mockResolvedValue({ scope: 'full', firstFailure: true });
    for (const kind of ['needs_reconnect', 'not_connected'] as const) {
      full.mockRejectedValue(new EbaySyncError('x', kind));
      await run();
    }
    expect(failure).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    expect(postFailure).not.toHaveBeenCalled();
  });

  it('backs off quietly after an unexpected error and goes on to the next seller', async () => {
    due('a', 'b');
    light.mockRejectedValueOnce(new Error('boom'));
    expect(await run()).toMatchObject({ synced: 1, failed: 1 });
    expect(failure.mock.calls).toEqual([['a', 'light', NOW]]);
    expect(postFailure).not.toHaveBeenCalled();
  });

  it('survives a claim or a record that fails', async () => {
    due('a', 'b');
    claim.mockRejectedValueOnce(new Error('db'));
    success.mockRejectedValue(new Error('db'));
    await expect(run()).resolves.toMatchObject({ due: 2 });
    expect(light.mock.calls.map((c) => c[0])).toEqual(['b']);
  });

  it('claims nobody new once the time budget is spent', async () => {
    due('a', 'b', 'c');
    let t = NOW.getTime();
    light.mockImplementation(async () => { t += 41_000; return OK; });
    expect(await run({ now: () => new Date(t) })).toMatchObject({ due: 3, synced: 1, skipped: 0 });
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it('returns zeros when the due list cannot be read', async () => {
    dbQuery.mockRejectedValue(new Error('db'));
    expect(await run()).toEqual({ due: 0, synced: 0, failed: 0, skipped: 0 });
  });
});
