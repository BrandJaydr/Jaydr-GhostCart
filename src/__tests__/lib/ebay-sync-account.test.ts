import { beforeEach, describe, expect, it, vi } from 'vitest';

const listings = vi.fn();
const orders = vi.fn();
vi.mock('@/lib/ebay/sync-listings', () => ({ syncEbayListings: (...a: unknown[]) => listings(...a) }));
vi.mock('@/lib/ebay/sync-orders', () => ({ syncEbayOrders: (...a: unknown[]) => orders(...a) }));

const postOrders = vi.fn();
const postReconnect = vi.fn();
const postFailure = vi.fn();
vi.mock('@/lib/notifications/sources/ebay', () => ({
  postOrderNotices: (...a: unknown[]) => postOrders(...a),
  postReconnectNotice: (...a: unknown[]) => postReconnect(...a),
  postSyncFailureNotice: (...a: unknown[]) => postFailure(...a),
}));

const { syncEbayAccount } = await import('@/lib/ebay/sync-account');
const { EbaySyncError } = await import('@/lib/ebay/connection');

const L = { active: 3, sold: 1, unsold: 0, ended: 0, linked: 1, partial: false, warnings: [] as string[] };

beforeEach(() => {
  listings.mockReset();
  orders.mockReset();
  postOrders.mockReset().mockResolvedValue(undefined);
  postReconnect.mockReset().mockResolvedValue(undefined);
  postFailure.mockReset().mockResolvedValue(undefined);
});

describe('syncEbayAccount', () => {
  it('syncs listings, then orders, and returns both', async () => {
    listings.mockResolvedValue(L);
    orders.mockResolvedValue({ orders: 4, linesWithoutCost: 1, warnings: [] });
    const s = await syncEbayAccount('t');
    expect(s).toMatchObject({ active: 3, orders: { synced: 4, linesWithoutCost: 1 }, partial: false });
  });

  it('keeps a good listings sync when orders fail, and says so as a warning', async () => {
    listings.mockResolvedValue(L);
    orders.mockRejectedValue(new EbaySyncError('eBay is unavailable right now (HTTP 503)', 'ebay_error'));
    const s = await syncEbayAccount('t');
    expect(s.active).toBe(3);
    expect(s.orders).toBeNull();
    expect(s.partial).toBe(true);
    expect(s.warnings[0]).toMatch(/Couldn't read orders: eBay is unavailable/);
  });

  it('hides unexpected order errors behind a plain message', async () => {
    listings.mockResolvedValue(L);
    orders.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    const s = await syncEbayAccount('t');
    expect(s.warnings.join(' ')).not.toContain('10.0.0.5');
  });

  it('does not read orders when listings fail to sync at all', async () => {
    listings.mockRejectedValue(new EbaySyncError('reconnect', 'needs_reconnect'));
    await expect(syncEbayAccount('t')).rejects.toMatchObject({ kind: 'needs_reconnect' });
    expect(orders).not.toHaveBeenCalled();
  });

  it('merges warnings from both', async () => {
    listings.mockResolvedValue({ ...L, partial: true, warnings: ["Couldn't read unsold listings"] });
    orders.mockResolvedValue({ orders: 1, linesWithoutCost: 0, warnings: ['1 order had item prices that did not add up'] });
    const s = await syncEbayAccount('t');
    expect(s.warnings).toHaveLength(2);
  });

  it('posts order notices after a good orders read', async () => {
    listings.mockResolvedValue(L);
    orders.mockResolvedValue({ orders: 4, newOrders: 2, firstRun: false, linesWithoutCost: 0, warnings: [] });
    await syncEbayAccount('t');
    expect(postOrders).toHaveBeenCalledWith('t', { newOrders: 2, firstRun: false });
  });

  it('posts no order notice when orders could not be read', async () => {
    listings.mockResolvedValue(L);
    orders.mockRejectedValue(new EbaySyncError('down', 'ebay_error'));
    await syncEbayAccount('t');
    expect(postOrders).not.toHaveBeenCalled();
  });

  it('posts a reconnect notice, then rethrows the same error', async () => {
    const err = new EbaySyncError('Reconnect eBay to continue.', 'needs_reconnect');
    listings.mockRejectedValue(err);
    await expect(syncEbayAccount('t')).rejects.toBe(err);
    expect(postReconnect).toHaveBeenCalledWith('t', 'Reconnect eBay to continue.');
    expect(postFailure).not.toHaveBeenCalled();
  });

  it('posts a failure notice for an eBay error, then rethrows', async () => {
    const err = new EbaySyncError('eBay is unavailable right now (HTTP 503)', 'ebay_error');
    listings.mockRejectedValue(err);
    await expect(syncEbayAccount('t')).rejects.toBe(err);
    expect(postFailure).toHaveBeenCalledWith('t', 'eBay is unavailable right now (HTTP 503)');
  });

  it('posts nothing when eBay is simply not connected', async () => {
    listings.mockRejectedValue(new EbaySyncError('Connect eBay first.', 'not_connected'));
    await expect(syncEbayAccount('t')).rejects.toMatchObject({ kind: 'not_connected' });
    expect(postReconnect).not.toHaveBeenCalled();
    expect(postFailure).not.toHaveBeenCalled();
  });
});
