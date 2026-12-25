import { describe, it, expect } from 'vitest';
import {
  EBAY_ACTION_HEADER,
  EMPTY_DEFAULTS,
  checkEbayReadiness,
  defaultsFromRow,
  fieldsFromRow,
  itemSpecificsOf,
  listingsToEbayCsv,
  missingCount,
  prefillItemSpecifics,
  type EbayDraft,
} from '@/lib/listings/fields';
import { rowToListing } from '@/lib/listings/row';
import { ListingDefaultsSchema, ListingUpdateSchema } from '@/lib/validation/schemas';

const complete: EbayDraft = {
  id: 'l1',
  title: 'Phone case, clear, shockproof',
  description: 'A clear case.',
  listPriceCents: 1299,
  currency: 'USD',
  imageUrls: ['https://img.example/1.jpg', 'https://img.example/2.jpg'],
  itemSpecifics: [
    { name: 'Brand', values: ['Unbranded'] },
    { name: 'Color', values: ['Black', 'Clear'] },
  ],
  sku: 'GC-1',
  categoryId: '20349',
  conditionId: 1000,
  conditionNote: null,
  quantity: 5,
  format: 'FixedPrice',
  duration: 'GTC',
  bestOfferEnabled: true,
  bestOfferMinCents: 1000,
  shippingPolicy: 'Free 5-10 days',
  returnPolicy: '30 day returns',
  paymentPolicy: null,
  handlingDays: 3,
  locationPostcode: '90210',
  locationCountry: 'US',
};

function parseCsv(text: string): string[][] {
  // Every cell is quoted by csvCell; good enough for these fixtures (no embedded newlines).
  return text
    .trim()
    .split('\r\n')
    .map((line) => line.slice(1, -1).split('","').map((c) => c.replace(/""/g, '"')));
}

describe('prefillItemSpecifics', () => {
  it('falls back to Unbranded / Does not apply when the supplier gave nothing', () => {
    expect(prefillItemSpecifics(null)).toEqual([
      { name: 'Brand', values: ['Unbranded'] },
      { name: 'MPN', values: ['Does not apply'] },
    ]);
  });

  it('uses supplier identifiers and adds UPC/EAN when present', () => {
    const s = prefillItemSpecifics({ brand: 'Acme', mpn: 'X-1', upc: '012345678905', ean: 4006381333931 });
    expect(s).toEqual([
      { name: 'Brand', values: ['Acme'] },
      { name: 'MPN', values: ['X-1'] },
      { name: 'UPC', values: ['012345678905'] },
      { name: 'EAN', values: ['4006381333931'] },
    ]);
  });

  it('adds one row per variant option name with distinct values, in order', () => {
    const s = prefillItemSpecifics({}, [
      { Color: 'Black', Size: 'M' },
      { Color: 'Red', Size: 'M' },
      { Color: 'Black', Size: 'L', brand: 'ignored' },
    ]);
    expect(s.slice(2)).toEqual([
      { name: 'Color', values: ['Black', 'Red'] },
      { name: 'Size', values: ['M', 'L'] },
    ]);
  });
});

describe('itemSpecificsOf', () => {
  it('cleans names and values and ignores junk', () => {
    expect(itemSpecificsOf({ itemSpecifics: [{ name: ' Color ', values: [' Red ', ''] }, { name: '', values: ['x'] }, null] })).toEqual([
      { name: 'Color', values: ['Red'] },
    ]);
    expect(itemSpecificsOf(null)).toEqual([]);
    expect(itemSpecificsOf({ itemSpecifics: 'nope' })).toEqual([]);
  });
});

describe('row mapping', () => {
  it('maps eBay columns and reads item specifics from attributes', () => {
    const l = rowToListing({
      id: 'l1', tenant_id: 't', product_id: 'p', marketplace: 'ebay', state: 'draft',
      title: 'T', description: 'D', list_price_cents: 100, currency: 'USD',
      attributes: { itemSpecifics: [{ name: 'Brand', values: ['Acme'] }], other: 1 },
      shipping: null, image_urls: null, idempotency_key: null, marketplace_listing_id: null,
      last_error: null, created_at: 'c', updated_at: 'u',
      sku: 'S', category_id: '20349', condition_id: 1000, condition_note: '', quantity: 2,
      format: 'FixedPrice', duration: 'GTC', best_offer_enabled: true, best_offer_min_cents: null,
      shipping_policy: 'Ship', return_policy: 'Ret', payment_policy: null, handling_days: 3,
      location_postcode: '90210', location_country: 'US',
    });
    expect(l.fields).toMatchObject({ sku: 'S', categoryId: '20349', conditionId: 1000, conditionNote: null, quantity: 2, bestOfferEnabled: true, handlingDays: 3 });
    expect(l.itemSpecifics).toEqual([{ name: 'Brand', values: ['Acme'] }]);
    expect(l.imageUrls).toEqual([]);
    expect(l.shipping).toEqual({});
  });

  it('fieldsFromRow tolerates a row from before migration 0024', () => {
    expect(fieldsFromRow({})).toMatchObject({ format: 'FixedPrice', duration: 'GTC', bestOfferEnabled: false, quantity: null });
  });

  it('defaultsFromRow returns built-in defaults when nothing is saved', () => {
    expect(defaultsFromRow(undefined)).toEqual(EMPTY_DEFAULTS);
    expect(defaultsFromRow({ handling_days: 5, location_country: 'GB' })).toMatchObject({ handlingDays: 5, locationCountry: 'GB', conditionId: null });
  });
});

describe('checkEbayReadiness', () => {
  it('passes a complete draft', () => {
    expect(missingCount(complete)).toBe(0);
  });

  it('lists each missing required field', () => {
    const items = checkEbayReadiness({
      ...complete,
      categoryId: null,
      shippingPolicy: null,
      locationPostcode: null,
      quantity: 0,
      itemSpecifics: [],
      imageUrls: [],
    });
    const missing = items.filter((i) => !i.ok).map((i) => i.key);
    expect(missing).toEqual(['images', 'category', 'brand', 'quantity', 'shipping', 'location']);
  });

  it('flags a non-numeric category and an over-long title', () => {
    const items = checkEbayReadiness({ ...complete, categoryId: 'Phone cases', title: 'x'.repeat(81) });
    expect(items.find((i) => i.key === 'category')?.ok).toBe(false);
    const title = items.find((i) => i.key === 'title');
    expect(title?.ok).toBe(false);
    expect(title?.hint).toMatch(/80/);
  });
});

describe('listingsToEbayCsv', () => {
  it('writes the eBay template header with C: columns as the union of item specifics', () => {
    const other: EbayDraft = { ...complete, id: 'l2', itemSpecifics: [{ name: 'brand', values: ['Acme'] }, { name: 'Material', values: ['TPU'] }] };
    const [header, row1, row2] = parseCsv(listingsToEbayCsv([complete, other]));
    expect(header[0]).toBe(EBAY_ACTION_HEADER);
    expect(header).toContain('*Category');
    expect(header).toContain('*ConditionID');
    expect(header).toContain('*DispatchTimeMax');
    expect(header.filter((h) => h.startsWith('C:'))).toEqual(['C:Brand', 'C:Color', 'C:Material']);

    const col = (row: string[], name: string) => row[header.indexOf(name)];
    expect(col(row1, EBAY_ACTION_HEADER)).toBe('Add');
    expect(col(row1, 'CustomLabel')).toBe('GC-1');
    expect(col(row1, '*Category')).toBe('20349');
    expect(col(row1, '*StartPrice')).toBe('12.99');
    expect(col(row1, '*Quantity')).toBe('5');
    expect(col(row1, 'BestOfferEnabled')).toBe('1');
    expect(col(row1, 'MinimumBestOfferPrice')).toBe('10.00');
    expect(col(row1, 'C:Color')).toBe('Black|Clear');
    expect(col(row1, 'PicURL')).toBe('https://img.example/1.jpg|https://img.example/2.jpg');
    expect(col(row1, 'ShippingProfileName')).toBe('Free 5-10 days');
    expect(col(row1, 'PostalCode')).toBe('90210');
    // Brand matched case-insensitively; missing specifics are blank.
    expect(col(row2, 'C:Brand')).toBe('Acme');
    expect(col(row2, 'C:Color')).toBe('');
    expect(col(row2, 'C:Material')).toBe('TPU');
  });

  it('keeps every row the same width as the header', () => {
    const rows = parseCsv(listingsToEbayCsv([complete, { ...complete, itemSpecifics: [] }]));
    expect(new Set(rows.map((r) => r.length)).size).toBe(1);
  });

  it('leaves the minimum offer blank when Best Offer is off', () => {
    const [header, row] = parseCsv(listingsToEbayCsv([{ ...complete, bestOfferEnabled: false }]));
    expect(row[header.indexOf('BestOfferEnabled')]).toBe('0');
    expect(row[header.indexOf('MinimumBestOfferPrice')]).toBe('');
  });

  it('neutralises formula-like supplier text', () => {
    const csv = listingsToEbayCsv([{ ...complete, title: '=HYPERLINK("x")' }]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('schemas', () => {
  it('accepts friendly defaults input and normalises it', () => {
    const r = ListingDefaultsSchema.parse({ categoryId: ' 20349 ', locationCountry: 'us', shippingPolicy: '  ', handlingDays: 3 });
    expect(r).toMatchObject({ categoryId: '20349', locationCountry: 'US', shippingPolicy: null, handlingDays: 3 });
  });

  it('rejects bad defaults', () => {
    expect(ListingDefaultsSchema.safeParse({ categoryId: 'phones' }).success).toBe(false);
    expect(ListingDefaultsSchema.safeParse({ handlingDays: 31 }).success).toBe(false);
    expect(ListingDefaultsSchema.safeParse({ locationCountry: 'USA' }).success).toBe(false);
  });

  it('accepts eBay fields and item specifics on a listing update', () => {
    const r = ListingUpdateSchema.safeParse({
      sku: 'A-1', quantity: 3, format: 'FixedPrice', bestOfferEnabled: true, bestOfferMinCents: 500,
      itemSpecifics: [{ name: 'Brand', values: ['Acme'] }],
    });
    expect(r.success).toBe(true);
    expect(ListingUpdateSchema.safeParse({ itemSpecifics: [{ name: '', values: [] }] }).success).toBe(false);
  });
});
