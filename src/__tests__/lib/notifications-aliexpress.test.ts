import { beforeEach, describe, expect, it, vi } from 'vitest';

const createNotice = vi.fn();
vi.mock('@/lib/notifications/create', () => ({ createNotice: (...a: unknown[]) => createNotice(...a) }));

type Q = { sql: string; params: unknown[] };
const queries: Q[] = [];
let hasEbayDraft = true;
let dbDown = false;
vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) => {
    if (dbDown) throw new Error('db down');
    return work({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        return { rowCount: hasEbayDraft ? 1 : 0, rows: hasEbayDraft ? [{ one: 1 }] : [] };
      },
    });
  }),
}));

const { priceChangeNotice, postSupplierChangeNotice } = await import('@/lib/notifications/sources/aliexpress');

const TENANT = '00000000-0000-0000-0000-000000000001';
const PRODUCT = '0c9d1e2f-3a4b-5c6d-7e8f-9a0b1c2d3e4f';
const base = { title: 'Leather Look Crossbody Bag', oldCents: 1000, newCents: 1000, oldStock: 5, inStock: true };

beforeEach(() => {
  queries.length = 0;
  hasEbayDraft = true;
  dbDown = false;
  createNotice.mockReset().mockResolvedValue([]);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('priceChangeNotice: price', () => {
  it('ignores a move under 5%', () => {
    expect(priceChangeNotice({ ...base, newCents: 1049 })).toBeNull(); // +4.9%
    expect(priceChangeNotice({ ...base, newCents: 951 })).toBeNull(); // -4.9%
  });

  it('reports exactly +5% as "up 5%"', () => {
    expect(priceChangeNotice({ ...base, newCents: 1050 })?.title).toBe('Supplier price up 5%: Leather Look Crossbody Bag');
  });

  it('reports -12.4% as "down 12%"', () => {
    expect(priceChangeNotice({ ...base, oldCents: 2500, newCents: 2190 })?.title).toBe('Supplier price down 12%: Leather Look Crossbody Bag');
  });

  it('says nothing when the price did not move', () => {
    expect(priceChangeNotice(base)).toBeNull();
  });

  it('says nothing when either price is missing, zero or not a number', () => {
    for (const [oldCents, newCents] of [[null, 1000], [1000, null], [0, 1000], [1000, 0], [null, null], [-5, 1000], [1000, Number.NaN]] as const) {
      expect(priceChangeNotice({ ...base, oldCents, newCents })).toBeNull();
    }
  });

  it('gives a body that tells the seller what to do, with no amounts that could go stale', () => {
    const up = priceChangeNotice({ ...base, newCents: 1200 })!;
    expect(up.body).toMatch(/eBay/);
    expect(up.body).not.toMatch(/\d/);
    expect(priceChangeNotice({ ...base, newCents: 800 })!.body).not.toBe(up.body);
  });

  it('cuts a very long product name so the percentage is never the part that is lost', () => {
    const n = priceChangeNotice({ ...base, title: 'x'.repeat(300), newCents: 1200 })!;
    expect(n.title.startsWith('Supplier price up 20%: ')).toBe(true);
    expect(n.title.length).toBeLessThanOrEqual(80);
    expect(n.title.endsWith('…')).toBe(true);
  });
});

describe('priceChangeNotice: stock', () => {
  it('reports a product that went from in stock to out of stock', () => {
    expect(priceChangeNotice({ ...base, oldStock: 5, inStock: false })?.title).toBe('Out of stock at supplier: Leather Look Crossbody Bag');
  });

  it('says nothing when it was already out of stock, or the old stock is unknown', () => {
    expect(priceChangeNotice({ ...base, oldStock: 0, inStock: false })).toBeNull();
    expect(priceChangeNotice({ ...base, oldStock: null, inStock: false })).toBeNull();
  });

  it('says nothing when still in stock', () => {
    expect(priceChangeNotice({ ...base, oldStock: 5, inStock: true })).toBeNull();
  });

  it('puts running out of stock ahead of a price move, as one notice', () => {
    const n = priceChangeNotice({ ...base, newCents: 1500, oldStock: 5, inStock: false })!;
    expect(n.title).toMatch(/^Out of stock at supplier/);
    expect(n.kind).toBe('stock');
  });
});

describe('postSupplierChangeNotice', () => {
  it('posts nothing for a product that has no eBay draft', async () => {
    hasEbayDraft = false;
    await postSupplierChangeNotice(TENANT, PRODUCT, { ...base, newCents: 1300 });
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('asks about eBay drafts of this product only', async () => {
    await postSupplierChangeNotice(TENANT, PRODUCT, { ...base, newCents: 1300 });
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toMatch(/FROM listing_drafts/);
    expect(queries[0].sql).toMatch(/marketplace = 'ebay'/);
    expect(queries[0].params).toEqual([PRODUCT]);
  });

  it('posts one price notice, grouped per product, linking to that product', async () => {
    await postSupplierChangeNotice(TENANT, PRODUCT, { ...base, newCents: 1300 });
    expect(createNotice).toHaveBeenCalledTimes(1);
    expect(createNotice.mock.calls[0][0]).toMatchObject({
      tenantId: TENANT,
      type: 'price',
      source: 'aliexpress',
      severity: 'important',
      title: 'Supplier price up 30%: Leather Look Crossbody Bag',
      link: `/products/${PRODUCT}/review`,
      groupKey: `price:${PRODUCT}`,
    });
  });

  it('keeps stock and price notices in separate groups so each body stays true', async () => {
    await postSupplierChangeNotice(TENANT, PRODUCT, { ...base, oldStock: 5, inStock: false });
    expect(createNotice.mock.calls[0][0]).toMatchObject({ groupKey: `stock:${PRODUCT}`, severity: 'important', title: expect.stringMatching(/^Out of stock/) });
  });

  it('treats a price drop as good news, not an alert', async () => {
    await postSupplierChangeNotice(TENANT, PRODUCT, { ...base, newCents: 700 });
    expect(createNotice.mock.calls[0][0].severity).toBe('info');
  });

  it('does not even look in the database when nothing changed enough', async () => {
    await postSupplierChangeNotice(TENANT, PRODUCT, base);
    expect(queries).toHaveLength(0);
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('never throws: not when the inbox is down, and not when the database is', async () => {
    createNotice.mockRejectedValue(new Error('inbox down'));
    await expect(postSupplierChangeNotice(TENANT, PRODUCT, { ...base, newCents: 1300 })).resolves.toBeUndefined();
    dbDown = true;
    await expect(postSupplierChangeNotice(TENANT, PRODUCT, { ...base, newCents: 1300 })).resolves.toBeUndefined();
  });
});
