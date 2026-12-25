import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const TENANT = '00000000-0000-0000-0000-000000000001';
const USER = '22222222-2222-2222-2222-222222222222';
const SUGGESTION = '11111111-1111-1111-1111-111111111111';

const query = vi.fn();

vi.mock('@/lib/db/index', () => ({
  db: { query: vi.fn(async () => ({ rowCount: 0, rows: [] })) },
  withTenant: vi.fn(async (_tenantId: string, work: (client: unknown) => Promise<unknown>) => work({ query })),
}));
vi.mock('@/lib/auth/tenant', () => ({
  getAuthenticatedTenantId: vi.fn(async () => TENANT),
}));
vi.mock('@/lib/auth/session-user', () => ({
  getAuthenticatedUserId: vi.fn(async () => USER),
}));

const { POST: applyPost, PATCH: applyPatch } = await import('@/app/api/repricing/apply/route');
const { POST: pausePost, GET: pauseGet } = await import('@/app/api/repricing/pause/route');
const auth = await import('@/lib/auth/tenant');

function jsonReq(url: string, method: string, body: unknown) {
  return new NextRequest(url, {
    method,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  query.mockReset();
});

describe('POST /api/repricing/apply', () => {
  it('returns 401 without a session', async () => {
    vi.mocked(auth.getAuthenticatedTenantId).mockResolvedValueOnce(null);
    const res = await applyPost(jsonReq('http://localhost/api/repricing/apply', 'POST', { suggestionId: SUGGESTION }));
    expect(res.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('returns 404 for a suggestion that is not in the caller tenant', async () => {
    query.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // ownership check
    const res = await applyPost(jsonReq('http://localhost/api/repricing/apply', 'POST', { suggestionId: SUGGESTION }));
    expect(res.status).toBe(404);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([SUGGESTION, TENANT]);
  });

  it('applies an owned, approved suggestion with the session user id', async () => {
    query
      .mockResolvedValueOnce({ rowCount: 1, rows: [{}] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ success: true }] });
    const res = await applyPost(jsonReq('http://localhost/api/repricing/apply', 'POST', { suggestionId: SUGGESTION }));
    expect(res.status).toBe(200);
    expect(query.mock.calls[1][1]).toEqual([SUGGESTION, USER]);
  });
});

describe('PATCH /api/repricing/apply', () => {
  it('rejects an invalid action', async () => {
    const res = await applyPatch(jsonReq('http://localhost/api/repricing/apply', 'PATCH', { suggestionId: SUGGESTION, action: 'delete' }));
    expect(res.status).toBe(400);
  });

  it('scopes approval to the caller tenant', async () => {
    query.mockResolvedValueOnce({ rowCount: 1, rows: [] });
    const res = await applyPatch(jsonReq('http://localhost/api/repricing/apply', 'PATCH', { suggestionId: SUGGESTION, action: 'approve' }));
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][1]).toEqual([SUGGESTION, TENANT, 'approved']);
  });

  it('returns 404 when nothing was updated', async () => {
    query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    const res = await applyPatch(jsonReq('http://localhost/api/repricing/apply', 'PATCH', { suggestionId: SUGGESTION, action: 'reject' }));
    expect(res.status).toBe(404);
  });
});

describe('/api/repricing/pause', () => {
  it('records the session user, not a placeholder', async () => {
    query.mockResolvedValueOnce({ rowCount: 1, rows: [{ success: true }] });
    const res = await pausePost(jsonReq('http://localhost/api/repricing/pause', 'POST', { paused: true, reason: 'test', scope: 'tenant' }));
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][1]).toEqual([TENANT, true, 'test', USER]);
  });

  it('GET reads the caller tenant pause state', async () => {
    query.mockResolvedValueOnce({ rowCount: 1, rows: [{ paused: false }] });
    const res = await pauseGet();
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][1]).toEqual([TENANT]);
  });
});
