import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatedNotice } from '@/lib/notifications/create';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({ sendNotification: (...a: unknown[]) => sendNotification(...a) }));

interface Q { sql: string; params: unknown[] }
let queries: Q[] = [];
let users: { id: string; last_seen_at: string | null; channels: unknown }[] = [];
let subs: { id: string; user_id: string; endpoint: string; p256dh: string; auth: string }[] = [];

vi.mock('@/lib/db/index', () => ({
  withTenant: async (_tenant: string, fn: (c: unknown) => unknown) =>
    fn({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('FROM users')) return { rows: users, rowCount: users.length };
        if (sql.includes('FROM push_subscriptions')) return { rows: subs, rowCount: subs.length };
        return { rows: [], rowCount: 1 };
      },
    }),
}));

const { buildPushPayload, isPushEndpointAllowed, pushConfigured, sendBrowserAlerts, sendTestPush } = await import('@/lib/notifications/channels/push');

const NOW = new Date('2026-12-22T12:00:00.000Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const TENANT = '00000000-0000-0000-0000-000000000001';

const notice = (over: Partial<CreatedNotice> = {}): CreatedNotice => ({
  id: 'n1',
  tenantId: TENANT,
  userId: 'u1',
  type: 'order',
  title: 'New eBay order',
  source: 'ebay',
  link: '/selling?status=sales',
  pushedAt: null,
  isRegroup: false,
  ...over,
});

const sqls = (needle: string) => queries.filter((q) => q.sql.includes(needle));

beforeEach(() => {
  queries = [];
  sendNotification.mockReset().mockResolvedValue({ statusCode: 201 });
  users = [{ id: 'u1', last_seen_at: null, channels: null }];
  subs = [{ id: 's1', user_id: 'u1', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'P', auth: 'A' }];
  process.env.WEB_PUSH_PUBLIC_KEY = 'pub';
  process.env.WEB_PUSH_PRIVATE_KEY = 'priv';
  process.env.WEB_PUSH_SUBJECT = 'mailto:ops@example.test';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('buildPushPayload', () => {
  it('carries the title, the source and the link, and nothing else', () => {
    const p = JSON.parse(buildPushPayload({ title: 'New eBay order', source: 'ebay', link: '/selling' }));
    expect(p).toEqual({ title: 'New eBay order', body: 'eBay', url: '/selling' });
  });

  it('cuts a long title at 80 characters with an ellipsis', () => {
    const p = JSON.parse(buildPushPayload({ title: 'x'.repeat(300), source: 'ebay', link: null }));
    expect(p.title).toHaveLength(80);
    expect(p.title.endsWith('…')).toBe(true);
  });

  it('falls back to the inbox when there is no link, or the link leaves the site', () => {
    const url = (link: string | null) => JSON.parse(buildPushPayload({ title: 't', source: 'ghostcart', link })).url;
    expect(url(null)).toBe('/notifications');
    expect(url('https://evil.example/x')).toBe('/notifications');
    expect(url('//evil.example/x')).toBe('/notifications');
    expect(url('javascript:alert(1)')).toBe('/notifications');
  });
});

describe('pushConfigured', () => {
  it('is false when any VAPID setting is missing', () => {
    expect(pushConfigured()).toBe(true);
    for (const k of ['WEB_PUSH_PUBLIC_KEY', 'WEB_PUSH_PRIVATE_KEY', 'WEB_PUSH_SUBJECT']) {
      const saved = process.env[k];
      delete process.env[k];
      expect(pushConfigured()).toBe(false);
      process.env[k] = saved;
    }
  });

  it('makes sendBrowserAlerts do nothing, without throwing', async () => {
    delete process.env.WEB_PUSH_PRIVATE_KEY;
    await expect(sendBrowserAlerts([notice()], NOW)).resolves.toBeUndefined();
    expect(sendNotification).not.toHaveBeenCalled();
    expect(queries).toHaveLength(0);
  });
});

describe('sendBrowserAlerts', () => {
  it('pushes to an idle user and records when', async () => {
    await sendBrowserAlerts([notice()], NOW);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    const [sub, payload, opts] = sendNotification.mock.calls[0];
    expect(sub).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'P', auth: 'A' } });
    expect(JSON.parse(payload)).toMatchObject({ title: 'New eBay order', url: '/selling?status=sales' });
    expect(opts.vapidDetails).toEqual({ subject: 'mailto:ops@example.test', publicKey: 'pub', privateKey: 'priv' });
    expect(sqls('SET pushed_at')).toHaveLength(1);
    expect(sqls('last_success_at')).toHaveLength(1);
  });

  it('does not push to a user who is active in the app right now', async () => {
    users = [{ id: 'u1', last_seen_at: ago(1), channels: null }];
    await sendBrowserAlerts([notice()], NOW);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('pushes again once the user has been away for more than two minutes', async () => {
    users = [{ id: 'u1', last_seen_at: ago(3), channels: null }];
    await sendBrowserAlerts([notice()], NOW);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('respects a user who turned browser alerts off for that type', async () => {
    users = [{ id: 'u1', last_seen_at: null, channels: { order: { browser: false } } }];
    await sendBrowserAlerts([notice()], NOW);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('does not push for a type that is not a browser type by default', async () => {
    await sendBrowserAlerts([notice({ type: 'system' })], NOW);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('skips a grouped notice pushed 5 minutes ago, sends one pushed 20 minutes ago', async () => {
    await sendBrowserAlerts([notice({ isRegroup: true, pushedAt: ago(5) })], NOW);
    expect(sendNotification).not.toHaveBeenCalled();
    await sendBrowserAlerts([notice({ isRegroup: true, pushedAt: ago(20) })], NOW);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('removes a subscription the push service says is gone (410 and 404)', async () => {
    for (const statusCode of [410, 404]) {
      queries = [];
      sendNotification.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode }));
      await sendBrowserAlerts([notice()], NOW);
      expect(sqls('DELETE FROM push_subscriptions')).toHaveLength(1);
      expect(sqls('DELETE FROM push_subscriptions')[0].params).toContain('s1');
    }
  });

  it('counts a failure but keeps the subscription on a 500', async () => {
    sendNotification.mockRejectedValueOnce(Object.assign(new Error('boom'), { statusCode: 500 }));
    await sendBrowserAlerts([notice()], NOW);
    expect(sqls('DELETE FROM push_subscriptions')).toHaveLength(0);
    expect(sqls('failure_count = failure_count + 1')).toHaveLength(1);
    expect(sqls('SET pushed_at')).toHaveLength(0);
  });

  it('does nothing for a user with no subscriptions', async () => {
    subs = [];
    await sendBrowserAlerts([notice()], NOW);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('never throws, even when the database fails', async () => {
    users = null as never;
    await expect(sendBrowserAlerts([notice()], NOW)).resolves.toBeUndefined();
  });
});

describe('sendTestPush', () => {
  it('pushes to every subscription of the user, even one who is active, and reports success', async () => {
    users = [{ id: 'u1', last_seen_at: ago(0), channels: null }];
    await expect(sendTestPush(TENANT, 'u1')).resolves.toBe(true);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sendNotification.mock.calls[0][1])).toMatchObject({ title: 'GhostCart test alert' });
  });

  it('reports false when the user has no subscription', async () => {
    subs = [];
    await expect(sendTestPush(TENANT, 'u1')).resolves.toBe(false);
  });

  it('reports false when push is not set up', async () => {
    delete process.env.WEB_PUSH_SUBJECT;
    await expect(sendTestPush(TENANT, 'u1')).resolves.toBe(false);
  });
});

describe('isPushEndpointAllowed', () => {
  const ok = (u: string) => isPushEndpointAllowed(u, {} as NodeJS.ProcessEnv);

  it('accepts the real browser push services', () => {
    expect(ok('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(ok('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    expect(ok('https://web.push.apple.com/QGx')).toBe(true);
    expect(ok('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
  });

  it('refuses anything that could point GhostCart at some other server', () => {
    expect(ok('https://127.0.0.1/x')).toBe(false);
    expect(ok('https://localhost/x')).toBe(false);
    expect(ok('https://169.254.169.254/latest')).toBe(false);
    expect(ok('https://evil.example/x')).toBe(false);
    expect(ok('https://fcm.googleapis.com.evil.example/x')).toBe(false);
    expect(ok('https://evilfcm.googleapis.com.evil.example/x')).toBe(false);
    expect(ok('https://user:pw@fcm.googleapis.com/x')).toBe(false);
    expect(ok('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(ok('http://fcm.googleapis.com/x')).toBe(false);
    expect(ok('not a url')).toBe(false);
  });

  it('lets the operator add a push service by host (WEB_PUSH_EXTRA_HOSTS), with its port', () => {
    const env = { WEB_PUSH_EXTRA_HOSTS: 'push.myhost.test, 127.0.0.1:3443' } as unknown as NodeJS.ProcessEnv;
    expect(isPushEndpointAllowed('https://push.myhost.test/x', env)).toBe(true);
    expect(isPushEndpointAllowed('https://127.0.0.1:3443/x', env)).toBe(true);
    expect(isPushEndpointAllowed('https://127.0.0.1:9999/x', env)).toBe(false);
    expect(isPushEndpointAllowed('https://other.test/x', env)).toBe(false);
  });
});

describe('a stored subscription whose host is not a push service', () => {
  it('is never sent to, and is removed', async () => {
    subs = [{ id: 's9', user_id: 'u1', endpoint: 'https://169.254.169.254/latest', p256dh: 'P', auth: 'A' }];
    await sendBrowserAlerts([notice()], NOW);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(sqls('DELETE FROM push_subscriptions')[0].params).toContain('s9');
    expect(sqls('SET pushed_at')).toHaveLength(0);
  });

  it('is not used by the test button either', async () => {
    subs = [{ id: 's9', user_id: 'u1', endpoint: 'https://localhost/x', p256dh: 'P', auth: 'A' }];
    await expect(sendTestPush(TENANT, 'u1')).resolves.toBe(false);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
