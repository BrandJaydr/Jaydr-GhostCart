import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { likePattern } from '@/lib/search/like';

const TENANT = '00000000-0000-0000-0000-000000000001';
const query = vi.fn();

vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_tenantId: string, work: (client: unknown) => Promise<unknown>) => work({ query })),
}));
vi.mock('@/lib/auth/tenant', () => ({
  getAuthenticatedTenantId: vi.fn(async () => TENANT),
}));

const { GET } = await import('@/app/api/search/route');
const auth = await import('@/lib/auth/tenant');
const db = await import('@/lib/db/index');

const req = (q: string) => new NextRequest(`http://localhost/api/search?q=${encodeURIComponent(q)}`);

beforeEach(() => {
  query.mockReset();
  vi.mocked(db.withTenant).mockClear();
});

describe('likePattern', () => {
  it('escapes LIKE wildcards so input matches literally', () => {
    expect(likePattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });
});

describe('GET /api/search', () => {
  it('returns 401 without a session', async () => {
    vi.mocked(auth.getAuthenticatedTenantId).mockResolvedValueOnce(null);
    const res = await GET(req('bag'));
    expect(res.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('skips the database for queries shorter than 2 characters', async () => {
    const res = await GET(req(' b '));
    expect(await res.json()).toMatchObject({ data: { products: [], listings: [] } });
    expect(query).not.toHaveBeenCalled();
  });

  it('searches products and listings in the caller tenant with an escaped pattern', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ id: 'p1', title: 'Canvas bag', primary_image_url: 'https://x/1.jpg', review_status: 'pending_review', supplier_price_cents: 0, currency: 'USD' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'l1', title: 'Canvas bag listing', state: 'draft', marketplace: 'ebay', list_price_cents: 2599, currency: 'USD' }] });

    const res = await GET(req('bag_%'));
    expect(res.status).toBe(200);
    expect(vi.mocked(db.withTenant).mock.calls[0][0]).toBe(TENANT);
    for (const [sql, params] of query.mock.calls) {
      expect(sql).toMatch(/tenant_id = \$1/);
      expect(sql).toMatch(/ESCAPE '\\'/);
      expect(params).toEqual([TENANT, '%bag\\_\\%%']);
    }
    const body = await res.json();
    expect(body.data.products).toEqual([
      { id: 'p1', title: 'Canvas bag', imageUrl: 'https://x/1.jpg', reviewStatus: 'pending_review', priceCents: 0, currency: 'USD' },
    ]);
    expect(body.data.listings[0]).toMatchObject({ id: 'l1', state: 'draft', priceCents: 2599 });
  });

  it('caps the query at 100 characters', async () => {
    query.mockResolvedValue({ rows: [] });
    await GET(req('a'.repeat(250)));
    expect(query.mock.calls[0][1][1]).toBe(`%${'a'.repeat(100)}%`);
  });

  it('returns 500 when the database fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValueOnce(new Error('boom'));
    const res = await GET(req('bag'));
    expect(res.status).toBe(500);
    spy.mockRestore();
  });
});
