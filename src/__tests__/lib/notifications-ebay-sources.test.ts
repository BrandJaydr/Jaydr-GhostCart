import { beforeEach, describe, expect, it, vi } from 'vitest';

const createNotice = vi.fn();
vi.mock('@/lib/notifications/create', () => ({ createNotice: (...a: unknown[]) => createNotice(...a) }));

const { postAttentionNotice, postOrderNotices, postReconnectNotice, postSyncFailureNotice, postMessageNotices, EBAY_INBOX_URL } = await import('@/lib/notifications/sources/ebay');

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

describe('postMessageNotices', () => {
  it('posts nothing on the first sync, whatever it found', async () => {
    await postMessageNotices(TENANT, { newMessages: 25, firstRun: true });
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('posts nothing when there are no new messages', async () => {
    await postMessageNotices(TENANT, { newMessages: 0, firstRun: false });
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('posts one grouped notice that points at the eBay inbox and carries no message content', async () => {
    await postMessageNotices(TENANT, { newMessages: 3, firstRun: false });
    expect(createNotice).toHaveBeenCalledTimes(1);
    const input = createNotice.mock.calls[0][0];
    expect(input).toMatchObject({
      tenantId: TENANT,
      type: 'message',
      source: 'ebay',
      groupKey: 'ebay-messages',
      count: 3,
      title: '3 new eBay buyer messages',
      body: 'Open your eBay inbox to read and reply.',
      link: EBAY_INBOX_URL,
    });
    expect(input.groupTitle(3)).toBe('3 new eBay buyer messages');
    expect(input.groupTitle(1)).toBe('New eBay buyer message');
    expect(EBAY_INBOX_URL).toMatch(/^https:\/\/[a-z.]*ebay\.com\//);
  });

  it('titles a single message plainly', async () => {
    await postMessageNotices(TENANT, { newMessages: 1, firstRun: false });
    expect(createNotice.mock.calls[0][0].title).toBe('New eBay buyer message');
  });

  it('never throws when the inbox is down', async () => {
    createNotice.mockRejectedValue(new Error('db down'));
    await expect(postMessageNotices(TENANT, { newMessages: 2, firstRun: false })).resolves.toBeUndefined();
  });
});

describe('postAttentionNotice', () => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ itemId: `${i}`, title: `Item ${i}`, n: 12 - i }));

  it('posts nothing for no listings', async () => {
    await postAttentionNotice(TENANT, 'watched', []);
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('posts one notice for watched listings, naming the most watched', async () => {
    await postAttentionNotice(TENANT, 'watched', items(4));
    expect(createNotice).toHaveBeenCalledTimes(1);
    const input = createNotice.mock.calls[0][0];
    expect(input).toMatchObject({
      tenantId: TENANT, type: 'attention', severity: 'info', source: 'ebay', link: '/selling',
      groupKey: 'ebay-attention-watched', count: 4,
      title: '4 listings are watched but not selling',
      body: 'Most watched: Item 0 (12 watchers).',
    });
    expect(input.groupTitle(1)).toBe('1 listing is watched but not selling');
  });

  it('posts one notice for fast sellers, naming the fastest', async () => {
    await postAttentionNotice(TENANT, 'selling_fast', items(2));
    const input = createNotice.mock.calls[0][0];
    expect(input).toMatchObject({
      groupKey: 'ebay-attention-selling-fast', count: 2,
      title: '2 listings are selling fast, check supplier stock',
      body: 'Fastest: Item 0 (12 sold in 24 hours).',
    });
    expect(input.groupTitle(1)).toBe('1 listing is selling fast, check supplier stock');
  });

  it('cuts a long listing title to 60 characters', async () => {
    await postAttentionNotice(TENANT, 'watched', [{ itemId: '1', title: 'x'.repeat(80), n: 5 }]);
    expect(createNotice.mock.calls[0][0].body).toBe(`Most watched: ${'x'.repeat(59)}… (5 watchers).`);
  });
});
