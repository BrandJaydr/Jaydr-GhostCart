import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const runTick = vi.fn();
vi.mock('@/lib/cron/tick', () => ({ runTick: () => runTick() }));

const route = await import('@/app/api/cron/tick/route');

const SUMMARY = { delivery: null, ebay: { due: 1, synced: 1, failed: 0, skipped: 0 } };
const req = (method: string, auth?: string) =>
  new NextRequest('http://localhost/api/cron/tick', { method, headers: auth ? { authorization: auth } : {} });

beforeEach(() => {
  runTick.mockReset().mockResolvedValue(SUMMARY);
  process.env.CRON_SECRET = 's3cret-token';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('POST /api/cron/tick', () => {
  it('answers 503 when no CRON_SECRET is configured, without running anything', async () => {
    delete process.env.CRON_SECRET;
    expect((await route.POST(req('POST', 'Bearer anything'))).status).toBe(503);
    expect(runTick).not.toHaveBeenCalled();
  });

  it('answers 401 with no token, a wrong token, or a token of another length', async () => {
    expect((await route.POST(req('POST'))).status).toBe(401);
    expect((await route.POST(req('POST', 'Bearer wrong-token!'))).status).toBe(401);
    expect((await route.POST(req('POST', 'Bearer x'))).status).toBe(401);
    expect((await route.POST(req('POST', 's3cret-token'))).status).toBe(401); // missing "Bearer "
    expect(runTick).not.toHaveBeenCalled();
  });

  it('runs one tick and returns the summary for the right token', async () => {
    const res = await route.POST(req('POST', 'Bearer s3cret-token'));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual(SUMMARY);
    expect(runTick).toHaveBeenCalledTimes(1);
  });

  it('also accepts GET with the same token, for cron services that only send GET', async () => {
    expect((await route.GET(req('GET', 'Bearer s3cret-token'))).status).toBe(200);
    expect((await route.GET(req('GET'))).status).toBe(401);
  });

  it('answers 500 if the run itself fails', async () => {
    runTick.mockRejectedValue(new Error('db down'));
    expect((await route.POST(req('POST', 'Bearer s3cret-token'))).status).toBe(500);
  });
});

describe('middleware', () => {
  it('lets the ping through without a session, and still guards other cron-looking paths', async () => {
    const { middleware } = await import('@/middleware');
    process.env.NEXTAUTH_SECRET = 'test-secret';
    expect((await middleware(req('POST'))).status).toBe(200);
    expect((await middleware(new NextRequest('http://localhost/api/cron/other'))).status).toBe(401);
  });
});
