import { beforeEach, describe, expect, it, vi } from 'vitest';

const createNotice = vi.fn();
vi.mock('@/lib/notifications/create', () => ({ createNotice: (...a: unknown[]) => createNotice(...a) }));

const { postOrderNotices, postReconnectNotice, postSyncFailureNotice } = await import('@/lib/notifications/sources/ebay');

const TENANT = '00000000-0000-0000-0000-000000000001';

beforeEach(() => {
  createNotice.mockReset().mockResolvedValue([]);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('postOrderNotices', () => {
  it('posts nothing on the first sync, whatever it found', async () => {
    await postOrderNotices(TENANT, { newOrders: 90, firstRun: true });
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('posts nothing when there are no new orders', async () => {
    await postOrderNotices(TENANT, { newOrders: 0, firstRun: false });
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('posts one grouped notice for a batch, counting the batch', async () => {
    await postOrderNotices(TENANT, { newOrders: 3, firstRun: false });
    expect(createNotice).toHaveBeenCalledTimes(1);
    const input = createNotice.mock.calls[0][0];
    expect(input).toMatchObject({
      tenantId: TENANT,
      type: 'order',
      source: 'ebay',
      groupKey: 'ebay-orders',
      count: 3,
      link: '/selling?status=sales',
    });
    expect(input.groupTitle(3)).toBe('3 new eBay orders');
    expect(input.groupTitle(1)).toBe('New eBay order');
    expect(input.title).toBe('3 new eBay orders');
  });

  it('titles a single order plainly', async () => {
    await postOrderNotices(TENANT, { newOrders: 1, firstRun: false });
    expect(createNotice.mock.calls[0][0].title).toBe('New eBay order');
  });

  it('never throws when the inbox is down', async () => {
    createNotice.mockRejectedValue(new Error('inbox down'));
    await expect(postOrderNotices(TENANT, { newOrders: 2, firstRun: false })).resolves.toBeUndefined();
  });
});

describe('sync problem notices', () => {
  it('asks the seller to reconnect, as an important sync notice', async () => {
    await postReconnectNotice(TENANT, 'eBay rejected the saved connection.');
    expect(createNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        type: 'sync',
        severity: 'important',
        source: 'ebay',
        title: 'Reconnect eBay',
        link: '/selling',
        groupKey: 'ebay-reconnect',
      }),
    );
  });

  it('reports a failed sync once per day, not once per attempt', async () => {
    await postSyncFailureNotice(TENANT, 'eBay is unavailable right now (HTTP 503)');
    expect(createNotice).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sync', title: 'eBay sync failed', groupKey: 'ebay-sync-failed' }),
    );
  });

  it('never throws when the inbox is down', async () => {
    createNotice.mockRejectedValue(new Error('inbox down'));
    await expect(postReconnectNotice(TENANT, 'x')).resolves.toBeUndefined();
    await expect(postSyncFailureNotice(TENANT, 'x')).resolves.toBeUndefined();
  });
});
