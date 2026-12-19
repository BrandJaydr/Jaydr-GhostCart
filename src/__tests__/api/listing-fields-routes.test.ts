import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

type Q = { sql: string; params: unknown[] };
const calls: Q[] = [];
let respond: (sql: string, params: unknown[]) => { rowCount: number; rows: unknown[] } = () => ({ rowCount: 0, rows: [] });

vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) =>
    work({
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        return respond(sql, params);
      },
    })),
}));
vi.mock('@/lib/auth/tenant', () => ({
  getAuthenticatedTenantId: vi.fn(async () => '00000000-0000-0000-0000-000000000001'),
}));

const listings = await import('@/app/api/listings/route');
const listing = await import('@/app/api/listings/[id]/route');
const defaults = await import('@/app/api/settings/listing-defaults/route');

const PRODUCT = '11111111-1111-4111-8111-111111111111';
const LISTING = '22222222-2222-4222-8222-222222222222';

const json = (url: string, method: string, body: unknown) =>
  new NextRequest(url, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  calls.length = 0;
});

describe('POST /api/listings pre-fills eBay fields', () => {
  it('uses workspace defaults, the single variant SKU and supplier identifiers', async () => {
    respond = (sql) => {
      if (sql.includes('FROM products')) {
        return { rowCount: 1, rows: [{ id: PRODUCT, title: 'Case', description: 'D', supplier_price_cents: 500, currency: 'USD', primary_image_url: 'https://i/1.jpg', additional_image_urls: [], review_status: 'approved', identifiers: { brand: 'Acme' } }] };
      }
      if (sql.includes('FROM listing_drafts')) return { rowCount: 0, rows: [] };
      if (sql.includes('tenant_listing_defaults')) {
        return { rowCount: 1, rows: [{ category_id: '20349', condition_id: 1000, quantity: 4, best_offer_enabled: true, shipping_policy: 'Ship', return_policy: 'Ret', payment_policy: null, handling_days: 5, location_postcode: '90210', location_country: 'US' }] };
      }
      if (sql.includes('product_variants')) return { rowCount: 1, rows: [{ sku: 'V-1', options: { Color: 'Black' } }] };
      if (sql.startsWith('INSERT INTO listing_drafts') || sql.includes('INSERT INTO listing_drafts')) {
        return { rowCount: 1, rows: [{ id: LISTING, state: 'draft', attributes: {}, created_at: 'c', updated_at: 'u' }] };
      }
      return { rowCount: 0, rows: [] };
    };
    const res = await listings.POST(json('http://x/api/listings', 'POST', { productId: PRODUCT, marketplace: 'ebay' }));
    expect(res.status).toBe(201);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO listing_drafts'))!;
    const p = insert.params;
    expect(JSON.parse(p[7] as string)).toEqual({
      itemSpecifics: [
        { name: 'Brand', values: ['Acme'] },
        { name: 'MPN', values: ['Does not apply'] },
        { name: 'Color', values: ['Black'] },
      ],
    });
    // sku, category, condition, quantity, best offer, shipping, return, payment, handling, postcode, country
    expect(p.slice(10)).toEqual(['V-1', '20349', 1000, 4, true, 'Ship', 'Ret', null, 5, '90210', 'US']);
  });

  it('falls back to built-in defaults and a product-based SKU', async () => {
    respond = (sql) => {
      if (sql.includes('FROM products')) {
        return { rowCount: 1, rows: [{ id: PRODUCT, title: 'Case', review_status: 'approved', identifiers: null }] };
      }
      if (sql.includes('INSERT INTO listing_drafts')) return { rowCount: 1, rows: [{ id: LISTING }] };
      return { rowCount: 0, rows: [] };
    };
    const res = await listings.POST(json('http://x/api/listings', 'POST', { productId: PRODUCT, marketplace: 'ebay' }));
    expect(res.status).toBe(201);
    const p = calls.find((c) => c.sql.includes('INSERT INTO listing_drafts'))!.params;
    expect(p[10]).toBe('GC-11111111');
    expect(p.slice(11)).toEqual([null, 1000, 1, false, null, null, null, 3, null, 'US']);
  });
});

describe('PUT /api/listings/[id] with eBay fields', () => {
  it('writes columns and merges item specifics into attributes', async () => {
    respond = (sql) => {
      if (sql.startsWith('SELECT id FROM listing_drafts')) return { rowCount: 1, rows: [{ id: LISTING }] };
      if (sql.startsWith('UPDATE listing_drafts')) return { rowCount: 1, rows: [{ id: LISTING, attributes: { itemSpecifics: [{ name: 'Brand', values: ['Acme'] }] }, category_id: '20349' }] };
      return { rowCount: 1, rows: [] };
    };
    const res = await listing.PUT(
      json(`http://x/api/listings/${LISTING}`, 'PUT', { categoryId: '20349', handlingDays: 3, itemSpecifics: [{ name: 'Brand', values: ['Acme'] }] }),
      { params: { id: LISTING } },
    );
    expect(res.status).toBe(200);
    const update = calls.find((c) => c.sql.startsWith('UPDATE listing_drafts'))!;
    expect(update.sql).toContain('category_id = $3');
    expect(update.sql).toContain('handling_days = $4');
    expect(update.sql).toContain(`attributes = jsonb_set(COALESCE(attributes, '{}'::jsonb), '{itemSpecifics}', $5::jsonb)`);
    expect(update.params.slice(2)).toEqual(['20349', 3, JSON.stringify([{ name: 'Brand', values: ['Acme'] }])]);
    const body = await res.json();
    expect(body.data.fields.categoryId).toBe('20349');
    expect(body.data.itemSpecifics).toEqual([{ name: 'Brand', values: ['Acme'] }]);
  });

  it('rejects an invalid category', async () => {
    const res = await listing.PUT(json(`http://x/api/listings/${LISTING}`, 'PUT', { categoryId: 'phones' }), { params: { id: LISTING } });
    expect(res.status).toBe(400);
  });
});

describe('/api/settings/listing-defaults', () => {
  it('GET returns built-in defaults when nothing is saved', async () => {
    respond = () => ({ rowCount: 0, rows: [] });
    const res = await defaults.GET();
    const body = await res.json();
    expect(body.data).toMatchObject({ conditionId: 1000, quantity: 1, handlingDays: 3, locationCountry: 'US', saved: false });
  });

  it('PUT upserts every defaultable field', async () => {
    respond = (sql) => (sql.includes('INSERT INTO tenant_listing_defaults')
      ? { rowCount: 1, rows: [{ shipping_policy: 'Ship', location_country: 'GB', best_offer_enabled: false }] }
      : { rowCount: 0, rows: [] });
    const res = await defaults.PUT(json('http://x/api/settings/listing-defaults', 'PUT', { shippingPolicy: 'Ship', locationCountry: 'gb' }));
    expect(res.status).toBe(200);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO tenant_listing_defaults'))!;
    expect(insert.sql).toContain('ON CONFLICT (tenant_id) DO UPDATE');
    expect(insert.params).toHaveLength(11);
    expect(insert.params).toContain('GB');
    expect((await res.json()).data).toMatchObject({ shippingPolicy: 'Ship', locationCountry: 'GB', saved: true });
  });

  it('PUT rejects a bad country code', async () => {
    const res = await defaults.PUT(json('http://x/api/settings/listing-defaults', 'PUT', { locationCountry: 'United States' }));
    expect(res.status).toBe(400);
  });
});
