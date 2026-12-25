import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const TENANT = '00000000-0000-0000-0000-000000000001';
const USER = '11111111-1111-1111-1111-111111111111';

const defaults = {
  channels: {},
  emailEnabled: false,
  whatsappEnabled: false,
  whatsappNumber: null,
  whatsappOptedInAt: null,
  promptState: 'unasked',
  promptSnoozedUntil: null,
  promptDeclines: 0,
};
const getPrefs = vi.fn();
const savePrefs = vi.fn();
vi.mock('@/lib/notifications/prefs', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/notifications/prefs')),
  getPrefs: (...a: unknown[]) => getPrefs(...a),
  savePrefs: (...a: unknown[]) => savePrefs(...a),
}));
vi.mock('@/lib/auth/tenant', () => ({ getAuthenticatedTenantId: vi.fn(async () => TENANT) }));
vi.mock('@/lib/auth/session-user', () => ({ getAuthenticatedUserId: vi.fn(async () => USER) }));

const route = await import('@/app/api/notifications/prefs/route');
const tenantAuth = await import('@/lib/auth/tenant');

const put = (body: unknown) =>
  new NextRequest('http://localhost/api/notifications/prefs', { method: 'PUT', body: JSON.stringify(body) });

const ENV_KEYS = [
  'WEB_PUSH_PUBLIC_KEY', 'WEB_PUSH_PRIVATE_KEY', 'WEB_PUSH_SUBJECT',
  'SMTP_HOST', 'EMAIL_FROM',
  'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TEMPLATE',
];

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  getPrefs.mockReset().mockResolvedValue({ ...defaults });
  savePrefs.mockReset().mockImplementation(async (_t, _u, patch) => ({ ...defaults, ...patch }));
});

describe('prefs route', () => {
  it('rejects signed-out callers', async () => {
    vi.mocked(tenantAuth.getAuthenticatedTenantId).mockResolvedValueOnce(null);
    expect((await route.GET()).status).toBe(401);
    vi.mocked(tenantAuth.getAuthenticatedTenantId).mockResolvedValueOnce(null);
    expect((await route.PUT(put({}))).status).toBe(401);
  });

  it('reports which channels are set up', async () => {
    let body = (await (await route.GET()).json()).data;
    expect(body.available).toEqual({ browser: false, email: false, whatsapp: false });

    process.env.SMTP_HOST = 'smtp.example.test';
    process.env.EMAIL_FROM = 'GhostCart <no-reply@example.test>';
    process.env.WHATSAPP_TOKEN = 't';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '1';
    process.env.WHATSAPP_TEMPLATE = 'ghostcart_alert';
    body = (await (await route.GET()).json()).data;
    expect(body.available).toEqual({ browser: false, email: true, whatsapp: true });
  });

  it('rejects a phone number that is not E.164', async () => {
    expect((await route.PUT(put({ whatsappNumber: '0712345678' }))).status).toBe(400);
    expect((await route.PUT(put({ whatsappNumber: '+14155550123' }))).status).toBe(200);
  });

  it('refuses to enable WhatsApp without explicit consent and a number', async () => {
    process.env.WHATSAPP_TOKEN = 't';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '1';
    process.env.WHATSAPP_TEMPLATE = 'x';
    expect((await route.PUT(put({ whatsappEnabled: true, whatsappNumber: '+14155550123' }))).status).toBe(400);
    expect((await route.PUT(put({ whatsappEnabled: true, whatsappConsent: true }))).status).toBe(400);
    const ok = await route.PUT(put({ whatsappEnabled: true, whatsappConsent: true, whatsappNumber: '+14155550123' }));
    expect(ok.status).toBe(200);
    const patch = savePrefs.mock.calls.at(-1)![2];
    expect(patch.whatsappEnabled).toBe(true);
    expect(typeof patch.whatsappOptedInAt).toBe('string');
  });

  it('refuses to enable WhatsApp when it is not set up', async () => {
    const res = await route.PUT(put({ whatsappEnabled: true, whatsappConsent: true, whatsappNumber: '+14155550123' }));
    expect(res.status).toBe(400);
  });

  it('clears the opt-in time when WhatsApp is turned off', async () => {
    await route.PUT(put({ whatsappEnabled: false }));
    expect(savePrefs.mock.calls.at(-1)![2]).toMatchObject({ whatsappEnabled: false, whatsappOptedInAt: null });
  });

  it('turns a prompt action into the next prompt state on the server', async () => {
    await route.PUT(put({ promptAction: 'notnow' }));
    expect(savePrefs.mock.calls.at(-1)![2]).toMatchObject({ promptState: 'snoozed', promptDeclines: 1 });
  });

  it('does not let a client set the prompt state directly', async () => {
    await route.PUT(put({ promptState: 'done' }));
    expect(savePrefs.mock.calls.at(-1)![2]).not.toHaveProperty('promptState');
  });

  it('rejects unknown notice types in the channel matrix', async () => {
    expect((await route.PUT(put({ channels: { bogus: { email: true } } }))).status).toBe(400);
    expect((await route.PUT(put({ channels: { order: { email: false } } }))).status).toBe(200);
  });
});
