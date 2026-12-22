import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const TENANT = '00000000-0000-0000-0000-000000000001';
const USER = '11111111-1111-1111-1111-111111111111';

interface Q { sql: string; params: unknown[] }
let queries: Q[] = [];
let failWith: { code: string } | null = null;
let deleted = 1;
let throttled = false;
vi.mock('@/lib/db/index', () => ({
  withTenant: async (_t: string, fn: (c: unknown) => unknown) =>
    fn({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (failWith && sql.includes('INSERT INTO push_subscriptions')) throw Object.assign(new Error('x'), failWith);
        if (sql.includes('last_test_at')) return { rows: [], rowCount: throttled ? 0 : 1 };
        return { rows: [], rowCount: sql.includes('DELETE') ? deleted : 1 };
      },
    }),
}));
vi.mock('@/lib/auth/tenant', () => ({ getAuthenticatedTenantId: vi.fn(async () => TENANT) }));
vi.mock('@/lib/auth/session-user', () => ({ getAuthenticatedUserId: vi.fn(async () => USER) }));
const sendTestPush = vi.fn();
vi.mock('@/lib/notifications/channels/push', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/notifications/channels/push')),
  sendTestPush: (...a: unknown[]) => sendTestPush(...a),
}));

const sendTestEmail = vi.fn();
vi.mock('@/lib/notifications/channels/email', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/notifications/channels/email')),
  sendTestEmail: (...a: unknown[]) => sendTestEmail(...a),
}));

const sendTestWhatsApp = vi.fn();
vi.mock('@/lib/notifications/channels/whatsapp', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/notifications/channels/whatsapp')),
  sendTestWhatsApp: (...a: unknown[]) => sendTestWhatsApp(...a),
}));

const push = await import('@/app/api/notifications/push/route');
const test = await import('@/app/api/notifications/test/route');
const tenantAuth = await import('@/lib/auth/tenant');

const req = (path: string, method: string, body: unknown) =>
  new NextRequest(`http://localhost/api/notifications/${path}`, { method, body: JSON.stringify(body) });

const SUB = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'BPubKey', auth: 'AuthSecret' } };

beforeEach(() => {
  queries = [];
  failWith = null;
  deleted = 1;
  throttled = false;
  sendTestPush.mockReset().mockResolvedValue(true);
  sendTestEmail.mockReset().mockResolvedValue(true);
  sendTestWhatsApp.mockReset().mockResolvedValue(true);
  for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TEMPLATE']) delete process.env[k];
  delete process.env.SMTP_HOST;
  delete process.env.EMAIL_FROM;
  vi.mocked(tenantAuth.getAuthenticatedTenantId).mockResolvedValue(TENANT);
  delete process.env.WEB_PUSH_PUBLIC_KEY;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('POST /api/notifications/push', () => {
  it('stores the subscription for the caller', async () => {
    const res = await push.POST(req('push', 'POST', SUB));
    expect(res.status).toBe(200);
    const q = queries.find((x) => x.sql.includes('INSERT INTO push_subscriptions'))!;
    expect(q.params).toEqual(expect.arrayContaining([TENANT, USER, SUB.endpoint, 'BPubKey', 'AuthSecret']));
    expect(q.sql).toContain('ON CONFLICT (endpoint)');
  });

  it('rejects an endpoint that is not https, and malformed bodies', async () => {
    expect((await push.POST(req('push', 'POST', { ...SUB, endpoint: 'http://push.example/abc' }))).status).toBe(400);
    expect((await push.POST(req('push', 'POST', { endpoint: SUB.endpoint }))).status).toBe(400);
    expect((await push.POST(req('push', 'POST', { ...SUB, keys: { p256dh: '', auth: 'a' } }))).status).toBe(400);
    expect(queries).toHaveLength(0);
  });

  it('says so, with a 409, when another account already owns this browser', async () => {
    failWith = { code: '42501' };
    const res = await push.POST(req('push', 'POST', SUB));
    expect(res.status).toBe(409);
  });

  it('needs a signed-in user', async () => {
    vi.mocked(tenantAuth.getAuthenticatedTenantId).mockResolvedValue(null as never);
    expect((await push.POST(req('push', 'POST', SUB))).status).toBe(401);
  });
});

describe('POST /api/notifications/push: where a browser says to send', () => {
  it('refuses an address that is not a browser push service', async () => {
    for (const endpoint of [
      'https://127.0.0.1/x',
      'https://169.254.169.254/latest',
      'https://evil.example/x',
      'https://fcm.googleapis.com.evil.example/x',
    ]) {
      const res = await push.POST(req('push', 'POST', { ...SUB, endpoint }));
      expect(res.status).toBe(400);
    }
    expect(queries.filter((x) => x.sql.includes('INSERT INTO push_subscriptions'))).toHaveLength(0);
  });
});

describe('DELETE /api/notifications/push', () => {
  it('removes only the caller’s subscription for that endpoint', async () => {
    const res = await push.DELETE(req('push', 'DELETE', { endpoint: SUB.endpoint }));
    expect(res.status).toBe(200);
    const q = queries.find((x) => x.sql.includes('DELETE FROM push_subscriptions'))!;
    expect(q.params).toEqual([SUB.endpoint, USER]);
  });

  it('rejects a missing endpoint', async () => {
    expect((await push.DELETE(req('push', 'DELETE', {}))).status).toBe(400);
  });
});

describe('POST /api/notifications/test: one test a minute', () => {
  it('claims the slot before sending, and answers 429 without sending when it is taken', async () => {
    process.env.WEB_PUSH_PUBLIC_KEY = 'pub';
    process.env.WEB_PUSH_PRIVATE_KEY = 'priv';
    process.env.WEB_PUSH_SUBJECT = 'mailto:ops@example.test';
    const ok = await test.POST(req('test', 'POST', { channel: 'browser' }));
    expect(ok.status).toBe(200);
    expect(queries.filter((x) => x.sql.includes('last_test_at'))).toHaveLength(1);

    throttled = true;
    sendTestPush.mockClear();
    const slow = await test.POST(req('test', 'POST', { channel: 'browser' }));
    expect(slow.status).toBe(429);
    expect(sendTestPush).not.toHaveBeenCalled();
  });

  it('does not use up the slot for a channel that is not set up', async () => {
    const res = await test.POST(req('test', 'POST', { channel: 'whatsapp' }));
    expect(res.status).toBe(400);
    expect(queries.filter((x) => x.sql.includes('last_test_at'))).toHaveLength(0);
  });
});

describe('POST /api/notifications/test', () => {
  it('sends a browser test and reports whether it went out', async () => {
    process.env.WEB_PUSH_PUBLIC_KEY = 'pub';
    process.env.WEB_PUSH_PRIVATE_KEY = 'priv';
    process.env.WEB_PUSH_SUBJECT = 'mailto:ops@example.test';
    const res = await test.POST(req('test', 'POST', { channel: 'browser' }));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ sent: true });
    expect(sendTestPush).toHaveBeenCalledWith(TENANT, USER);
  });

  it('reports sent:false when the browser has no subscription', async () => {
    process.env.WEB_PUSH_PUBLIC_KEY = 'pub';
    process.env.WEB_PUSH_PRIVATE_KEY = 'priv';
    process.env.WEB_PUSH_SUBJECT = 'mailto:ops@example.test';
    sendTestPush.mockResolvedValue(false);
    expect((await (await test.POST(req('test', 'POST', { channel: 'browser' }))).json()).data).toEqual({ sent: false });
  });

  it('refuses a channel that is not set up, without trying', async () => {
    const res = await test.POST(req('test', 'POST', { channel: 'browser' }));
    expect(res.status).toBe(400);
    expect(sendTestPush).not.toHaveBeenCalled();
  });

  it('sends an email test to the account address when SMTP is set up', async () => {
    process.env.SMTP_HOST = 'smtp.example.test';
    process.env.EMAIL_FROM = 'x@example.test';
    const res = await test.POST(req('test', 'POST', { channel: 'email' }));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ sent: true });
    expect(sendTestEmail).toHaveBeenCalledWith(TENANT, USER);
  });

  it('reports sent:false when the mail server refuses the test', async () => {
    process.env.SMTP_HOST = 'smtp.example.test';
    process.env.EMAIL_FROM = 'x@example.test';
    sendTestEmail.mockResolvedValue(false);
    expect((await (await test.POST(req('test', 'POST', { channel: 'email' }))).json()).data).toEqual({ sent: false });
  });

  it('refuses an email test when SMTP is not set up', async () => {
    expect((await test.POST(req('test', 'POST', { channel: 'email' }))).status).toBe(400);
    expect(sendTestEmail).not.toHaveBeenCalled();
  });

  it('sends a WhatsApp test only when WhatsApp is set up', async () => {
    expect((await test.POST(req('test', 'POST', { channel: 'whatsapp' }))).status).toBe(400);
    expect(sendTestWhatsApp).not.toHaveBeenCalled();

    process.env.WHATSAPP_TOKEN = 't';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '1';
    process.env.WHATSAPP_TEMPLATE = 'x';
    const res = await test.POST(req('test', 'POST', { channel: 'whatsapp' }));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ sent: true });
    expect(sendTestWhatsApp).toHaveBeenCalledWith(TENANT, USER);
  });

  it('refuses an unknown channel', async () => {
    expect((await test.POST(req('test', 'POST', { channel: 'carrier-pigeon' }))).status).toBe(400);
  });

  it('needs a signed-in user', async () => {
    vi.mocked(tenantAuth.getAuthenticatedTenantId).mockResolvedValue(null as never);
    expect((await test.POST(req('test', 'POST', { channel: 'browser' }))).status).toBe(401);
  });
});
