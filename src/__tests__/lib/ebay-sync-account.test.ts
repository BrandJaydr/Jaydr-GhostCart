import { beforeEach, describe, expect, it, vi } from 'vitest';

const listings = vi.fn();
const orders = vi.fn();
const messages = vi.fn();
vi.mock('@/lib/ebay/sync-messages', () => ({ syncEbayMessages: (...a: unknown[]) => messages(...a) }));
vi.mock('@/lib/ebay/sync-listings', () => ({ syncEbayListings: (...a: unknown[]) => listings(...a) }));
vi.mock('@/lib/ebay/sync-orders', () => ({ syncEbayOrders: (...a: unknown[]) => orders(...a) }));

const postOrders = vi.fn();
const postMessages = vi.fn();
const postReconnect = vi.fn();
const postFailure = vi.fn();
vi.mock('@/lib/notifications/sources/ebay', () => ({
  postOrderNotices: (...a: unknown[]) => postOrders(...a),
  postMessageNotices: (...a: unknown[]) => postMessages(...a),
  postReconnectNotice: (...a: unknown[]) => postReconnect(...a),
  postSyncFailureNotice: (...a: unknown[]) => postFailure(...a),
}));

const attention = vi.fn();
vi.mock('@/lib/ebay/attention', () => ({ runAttention: (...a: unknown[]) => attention(...a) }));

const { syncEbayAccount, syncEbayActivity } = await import('@/lib/ebay/sync-account');
const { EbaySyncError } = await import('@/lib/ebay/connection');

const L = { active: 3, sold: 1, unsold: 0, ended: 0, linked: 1, partial: false, warnings: [] as string[] };

beforeEach(() => {
  listings.mockReset();
  attention.mockReset().mockResolvedValue(undefined);
  orders.mockReset();
  messages.mockReset().mockResolvedValue({ newMessages: 0, firstRun: false });
  postMessages.mockReset().mockResolvedValue(undefined);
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

  it('reads buyer messages after orders and posts their notice', async () => {
    listings.mockResolvedValue(L);
    orders.mockResolvedValue({ orders: 1, newOrders: 0, firstRun: false, linesWithoutCost: 0, warnings: [] });
    messages.mockResolvedValue({ newMessages: 2, firstRun: false });
    const s = await syncEbayAccount('t');
    expect(postMessages).toHaveBeenCalledWith('t', { newMessages: 2, firstRun: false });
    expect(s.partial).toBe(false);
  });

  it('turns a message-sync failure into a warning and keeps listings and orders', async () => {
    listings.mockResolvedValue(L);
    orders.mockResolvedValue({ orders: 4, newOrders: 1, firstRun: false, linesWithoutCost: 0, warnings: [] });
    messages.mockRejectedValue(new EbaySyncError('eBay is unavailable right now (HTTP 503)', 'ebay_error'));
    const s = await syncEbayAccount('t');
    expect(s.active).toBe(3);
    expect(s.orders).toEqual({ synced: 4, linesWithoutCost: 0 });
    expect(s.partial).toBe(true);
    expect(s.warnings.join(' ')).toMatch(/Couldn't read messages: eBay is unavailable/);
    expect(postMessages).not.toHaveBeenCalled();
    expect(postOrders).toHaveBeenCalled();
  });

  it('still reads messages when orders could not be read', async () => {
    listings.mockResolvedValue(L);
    orders.mockRejectedValue(new EbaySyncError('down', 'ebay_error'));
    messages.mockResolvedValue({ newMessages: 1, firstRun: false });
    await syncEbayAccount('t');
    expect(postMessages).toHaveBeenCalledWith('t', { newMessages: 1, firstRun: false });
  });

  it('hides an unexpected message error behind a plain warning', async () => {
    listings.mockResolvedValue(L);
    orders.mockResolvedValue({ orders: 0, newOrders: 0, firstRun: false, linesWithoutCost: 0, warnings: [] });
    messages.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    const s = await syncEbayAccount('t');
    expect(s.warnings.join(' ')).toMatch(/Couldn't read messages/);
    expect(s.warnings.join(' ')).not.toContain('10.0.0.5');
  });

  it('does not let a failing notice break the sync', async () => {
    listings.mockResolvedValue(L);
    orders.mockResolvedValue({ orders: 0, newOrders: 0, firstRun: false, linesWithoutCost: 0, warnings: [] });
    messages.mockResolvedValue({ newMessages: 1, firstRun: false });
    postMessages.mockRejectedValue(new Error('inbox exploded'));
    const s = await syncEbayAccount('t');
    expect(s.active).toBe(3);
  });
});

const O = { orders: 4, newOrders: 1, firstRun: false, linesWithoutCost: 0, warnings: [] };
const reconnect = new EbaySyncError('Reconnect eBay to continue.', 'needs_reconnect');

describe('syncEbayActivity', () => {
  it('reads orders and messages but never listings', async () => {
    orders.mockResolvedValue(O);
    const s = await syncEbayActivity('t');
    expect(s).toEqual({ orders: { synced: 4, linesWithoutCost: 0 }, warnings: [], needsReconnect: false, ebayError: null });
    expect(messages).toHaveBeenCalled();
    expect(listings).not.toHaveBeenCalled();
  });

  it('posts one reconnect notice and stops when orders find the connection rejected', async () => {
    orders.mockRejectedValue(reconnect);
    const s = await syncEbayActivity('t');
    expect(s).toMatchObject({ needsReconnect: true, orders: null, ebayError: null });
    expect(postReconnect.mock.calls).toEqual([['t', 'Reconnect eBay to continue.']]);
    expect(messages).not.toHaveBeenCalled();
  });

  it('does the same when messages find it, keeping the orders', async () => {
    orders.mockResolvedValue(O);
    messages.mockRejectedValue(reconnect);
    const s = await syncEbayActivity('t');
    expect(s).toMatchObject({ needsReconnect: true, orders: { synced: 4 } });
    expect(postReconnect).toHaveBeenCalledTimes(1);
  });

  it('reports an eBay failure reading orders, but not an unexpected one, as eBay\'s', async () => {
    orders.mockRejectedValue(new EbaySyncError('down', 'ebay_error'));
    expect((await syncEbayActivity('t')).ebayError).toBe('down');
    orders.mockRejectedValue(new Error('db'));
    expect(await syncEbayActivity('t')).toMatchObject({ ebayError: null, orders: null });
  });
});

describe('scheduled runs', () => {
  it('can rethrow an eBay failure without posting about it', async () => {
    const err = new EbaySyncError('down', 'ebay_error');
    listings.mockRejectedValue(err);
    await expect(syncEbayAccount('t', {}, { notifyFailure: false })).rejects.toBe(err);
    expect(postFailure).not.toHaveBeenCalled();
  });

  it('checks both attention rules after a full sync, one after a light sync', async () => {
    listings.mockResolvedValue(L);
    orders.mockResolvedValue(O);
    const now = new Date('2026-12-22T12:00:00Z');
    await syncEbayAccount('t', { now: () => now });
    await syncEbayActivity('t', { now: () => now });
    expect(attention.mock.calls).toEqual([
      ['t', ['watched', 'selling_fast'], now],
      ['t', ['selling_fast'], now],
    ]);
  });

  it('checks no rule when orders could not be read', async () => {
    listings.mockResolvedValue(L);
    orders.mockRejectedValue(new EbaySyncError('down', 'ebay_error'));
    await syncEbayAccount('t');
    expect(attention).not.toHaveBeenCalled();
  });
});
