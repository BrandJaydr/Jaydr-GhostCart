import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const TENANT = '00000000-0000-0000-0000-000000000001';
const USER = '11111111-1111-1111-1111-111111111111';
const ID = '22222222-2222-2222-2222-222222222222';

const store = {
  listNotices: vi.fn(),
  unreadCount: vi.fn(),
  markRead: vi.fn(),
  setDismissed: vi.fn(),
  touchSeen: vi.fn(),
};
vi.mock('@/lib/notifications/store', () => store);
vi.mock('@/lib/auth/tenant', () => ({ getAuthenticatedTenantId: vi.fn(async () => TENANT) }));
vi.mock('@/lib/auth/session-user', () => ({ getAuthenticatedUserId: vi.fn(async () => USER) }));

const list = await import('@/app/api/notifications/route');
const read = await import('@/app/api/notifications/read/route');
const one = await import('@/app/api/notifications/[id]/route');
const tenantAuth = await import('@/lib/auth/tenant');

const get = (qs = '') => new NextRequest(`http://localhost/api/notifications${qs}`);
const post = (body: unknown) =>
  new NextRequest('http://localhost/api/notifications/read', { method: 'POST', body: JSON.stringify(body) });
const patch = (body: unknown) =>
  new NextRequest(`http://localhost/api/notifications/${ID}`, { method: 'PATCH', body: JSON.stringify(body) });

beforeEach(() => {
  Object.values(store).forEach((f) => f.mockReset());
  store.listNotices.mockResolvedValue([]);
  store.unreadCount.mockResolvedValue(0);
  store.markRead.mockResolvedValue(2);
  store.setDismissed.mockResolvedValue(true);
});

describe('signed-out callers', () => {
  it('get 401 on every route', async () => {
    const auth = vi.mocked(tenantAuth.getAuthenticatedTenantId);
    auth.mockResolvedValueOnce(null);
    expect((await list.GET(get())).status).toBe(401);
    auth.mockResolvedValueOnce(null);
    expect((await read.POST(post({ all: true }))).status).toBe(401);
    auth.mockResolvedValueOnce(null);
    expect((await one.PATCH(patch({ dismissed: true }), { params: { id: ID } })).status).toBe(401);
    expect(store.listNotices).not.toHaveBeenCalled();
  });
});

describe('GET /api/notifications', () => {
  it('passes parsed options to listNotices and returns the unread count', async () => {
    store.unreadCount.mockResolvedValue(4);
    const res = await list.GET(get('?filter=unread&type=order&dismissed=1&limit=10&before=2026-12-21T00:00:00.000Z'));
    expect(res.status).toBe(200);
    expect(store.listNotices).toHaveBeenCalledWith(TENANT, USER, {
      filter: 'unread',
      type: 'order',
      includeDismissed: true,
      limit: 10,
      before: '2026-12-21T00:00:00.000Z',
    });
    const body = await res.json();
    expect(body.data.unread).toBe(4);
    expect(typeof body.data.now).toBe('string');
  });

  it('records activity only when the tab says it is visible', async () => {
    await list.GET(get());
    expect(store.touchSeen).not.toHaveBeenCalled();
    await list.GET(get('?visible=1'));
    expect(store.touchSeen).toHaveBeenCalledWith(TENANT, USER);
  });

  it('rejects an oversized page', async () => {
    expect((await list.GET(get('?limit=500'))).status).toBe(400);
  });
});

describe('POST /api/notifications/read', () => {
  it('rejects an empty body', async () => {
    expect((await read.POST(post({}))).status).toBe(400);
  });
  it('marks everything read', async () => {
    const res = await read.POST(post({ all: true }));
    expect(store.markRead).toHaveBeenCalledWith(TENANT, USER, 'all');
    expect((await res.json()).data.updated).toBe(2);
  });
  it('marks named notices read', async () => {
    await read.POST(post({ ids: [ID] }));
    expect(store.markRead).toHaveBeenCalledWith(TENANT, USER, [ID]);
  });
});

describe('PATCH /api/notifications/[id]', () => {
  it('rejects a non-boolean dismissed', async () => {
    expect((await one.PATCH(patch({ dismissed: 'yes' }), { params: { id: ID } })).status).toBe(400);
  });
  it('dismisses and restores', async () => {
    expect((await one.PATCH(patch({ dismissed: true }), { params: { id: ID } })).status).toBe(200);
    expect(store.setDismissed).toHaveBeenCalledWith(TENANT, USER, ID, true);
  });
  it('returns 404 for a notice that is not the caller\'s', async () => {
    store.setDismissed.mockResolvedValue(false);
    expect((await one.PATCH(patch({ dismissed: true }), { params: { id: ID } })).status).toBe(404);
  });
  it('returns 404 for a malformed id without touching the database', async () => {
    expect((await one.PATCH(patch({ dismissed: true }), { params: { id: 'nope' } })).status).toBe(404);
    expect(store.setDismissed).not.toHaveBeenCalled();
  });
});
