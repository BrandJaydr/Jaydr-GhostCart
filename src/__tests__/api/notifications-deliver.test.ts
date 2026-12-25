import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const runAllDeliveries = vi.fn();
vi.mock('@/lib/notifications/deliver', () => ({ runAllDeliveries: (...a: unknown[]) => runAllDeliveries(...a) }));

const route = await import('@/app/api/notifications/deliver/route');

const SUMMARY = { tenants: 2, emails: 1, whatsapp: 0, nudges: 1, purged: 3 };
const req = (method: string, auth?: string) =>
  new NextRequest('http://localhost/api/notifications/deliver', { method, headers: auth ? { authorization: auth } : {} });

beforeEach(() => {
  runAllDeliveries.mockReset().mockResolvedValue(SUMMARY);
  process.env.CRON_SECRET = 's3cret-token';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('POST /api/notifications/deliver', () => {
  it('answers 503 when no CRON_SECRET is configured, without running anything', async () => {
    delete process.env.CRON_SECRET;
    expect((await route.POST(req('POST', 'Bearer anything'))).status).toBe(503);
    expect(runAllDeliveries).not.toHaveBeenCalled();
  });

  it('answers 401 with no token, a wrong token, or a token of another length', async () => {
    expect((await route.POST(req('POST'))).status).toBe(401);
    expect((await route.POST(req('POST', 'Bearer wrong-token!'))).status).toBe(401);
    expect((await route.POST(req('POST', 'Bearer x'))).status).toBe(401);
    expect((await route.POST(req('POST', 's3cret-token'))).status).toBe(401); // missing "Bearer "
    expect(runAllDeliveries).not.toHaveBeenCalled();
  });

  it('runs the deliveries once and returns the summary for the right token', async () => {
    const res = await route.POST(req('POST', 'Bearer s3cret-token'));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual(SUMMARY);
    expect(runAllDeliveries).toHaveBeenCalledTimes(1);
  });

  it('also accepts GET with the same token, for cron services that only send GET', async () => {
    expect((await route.GET(req('GET', 'Bearer s3cret-token'))).status).toBe(200);
    expect((await route.GET(req('GET'))).status).toBe(401);
  });

  it('answers 500 if the run itself fails', async () => {
    runAllDeliveries.mockRejectedValue(new Error('db down'));
    expect((await route.POST(req('POST', 'Bearer s3cret-token'))).status).toBe(500);
  });
});
