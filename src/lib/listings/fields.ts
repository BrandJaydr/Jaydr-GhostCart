/**
 * eBay listing fields (Docs/EBAY_LISTING_FIELDS_PLAN.md, Phase 1).
 *
 * Pure helpers shared by the listing API routes, the draft editor, the
 * Settings → Listing defaults page and the CSV export. No database access here.
 */

import { toCsv } from '@/lib/export/csv';

export interface ItemSpecific {
  name: string;
  values: string[];
}

/** Per-draft eBay fields stored in their own listing_drafts columns. */
export interface ListingFields {
  sku: string | null;
  categoryId: string | null;
  conditionId: number | null;
  conditionNote: string | null;
  quantity: number | null;
  format: 'FixedPrice' | 'Auction';
  duration: string;
  bestOfferEnabled: boolean;
  bestOfferMinCents: number | null;
  shippingPolicy: string | null;
  returnPolicy: string | null;
  paymentPolicy: string | null;
  handlingDays: number | null;
  locationPostcode: string | null;
  locationCountry: string | null;
}

/** API field name → listing_drafts column. */
export const LISTING_FIELD_COLUMNS: Record<keyof ListingFields, string> = {
  sku: 'sku',
  categoryId: 'category_id',
  conditionId: 'condition_id',
  conditionNote: 'condition_note',
  quantity: 'quantity',
  format: 'format',
  duration: 'duration',
  bestOfferEnabled: 'best_offer_enabled',
  bestOfferMinCents: 'best_offer_min_cents',
  shippingPolicy: 'shipping_policy',
  returnPolicy: 'return_policy',
  paymentPolicy: 'payment_policy',
  handlingDays: 'handling_days',
  locationPostcode: 'location_postcode',
  locationCountry: 'location_country',
};

/** Fields a workspace can set once in Settings → Listing defaults. */
export const DEFAULTABLE_FIELDS = [
  'categoryId',
  'conditionId',
  'quantity',
  'bestOfferEnabled',
  'shippingPolicy',
  'returnPolicy',
  'paymentPolicy',
  'handlingDays',
  'locationPostcode',
  'locationCountry',
] as const satisfies readonly (keyof ListingFields)[];

export type ListingDefaults = Pick<ListingFields, (typeof DEFAULTABLE_FIELDS)[number]>;

export const EMPTY_DEFAULTS: ListingDefaults = {
  categoryId: null,
  conditionId: 1000,
  quantity: 1,
  bestOfferEnabled: false,
  shippingPolicy: null,
  returnPolicy: null,
  paymentPolicy: null,
  handlingDays: 3,
  locationPostcode: null,
  locationCountry: 'US',
};

/** eBay US condition IDs most sellers use. Some categories allow only a subset. */
export const EBAY_CONDITIONS: { id: number; label: string }[] = [
  { id: 1000, label: 'New' },
  { id: 1500, label: 'New other (see details)' },
  { id: 1750, label: 'New with defects' },
  { id: 2000, label: 'Certified refurbished' },
  { id: 2500, label: 'Seller refurbished' },
  { id: 3000, label: 'Used' },
  { id: 7000, label: 'For parts or not working' },
];

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v).trim());

/** Read the eBay fields from a listing_drafts (or tenant_listing_defaults) row. */
export function fieldsFromRow(row: Record<string, unknown>): ListingFields {
  return {
    sku: str(row.sku),
    categoryId: str(row.category_id),
    conditionId: num(row.condition_id),
    conditionNote: str(row.condition_note),
    quantity: num(row.quantity),
    format: row.format === 'Auction' ? 'Auction' : 'FixedPrice',
    duration: str(row.duration) ?? 'GTC',
    bestOfferEnabled: row.best_offer_enabled === true,
    bestOfferMinCents: num(row.best_offer_min_cents),
    shippingPolicy: str(row.shipping_policy),
    returnPolicy: str(row.return_policy),
    paymentPolicy: str(row.payment_policy),
    handlingDays: num(row.handling_days),
    locationPostcode: str(row.location_postcode),
    locationCountry: str(row.location_country),
  };
}

export function defaultsFromRow(row: Record<string, unknown> | undefined): ListingDefaults {
  if (!row) return { ...EMPTY_DEFAULTS };
  const f = fieldsFromRow(row);
  const out = {} as Record<string, unknown>;
  for (const k of DEFAULTABLE_FIELDS) out[k] = f[k];
  return out as ListingDefaults;
}

/** Item specifics stored on a draft (attributes.itemSpecifics), cleaned up. */
export function itemSpecificsOf(attributes: unknown): ItemSpecific[] {
  const raw = (attributes as { itemSpecifics?: unknown } | null)?.itemSpecifics;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s) => ({
      name: String((s as ItemSpecific)?.name ?? '').trim(),
      values: Array.isArray((s as ItemSpecific)?.values)
        ? (s as ItemSpecific).values.map((v) => String(v).trim()).filter(Boolean)
        : [],
    }))
    .filter((s) => s.name.length > 0);
}

const pick = (o: Record<string, unknown>, ...keys: string[]): string | null => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  return null;
};

/**
 * Starting item specifics for a new draft: Brand and MPN (eBay asks for them in
 * most categories, with "Unbranded" / "Does not apply" when unknown), UPC/EAN
 * when the supplier gave one, then one row per variant option name (Color,
 * Size…) with the values seen across variants.
 */
export function prefillItemSpecifics(
  identifiers: Record<string, unknown> | null | undefined,
  variantOptions: Record<string, unknown>[] = [],
): ItemSpecific[] {
  const ids = identifiers ?? {};
  const specifics: ItemSpecific[] = [
    { name: 'Brand', values: [pick(ids, 'brand', 'Brand') ?? 'Unbranded'] },
    { name: 'MPN', values: [pick(ids, 'mpn', 'MPN') ?? 'Does not apply'] },
  ];
  const upc = pick(ids, 'upc', 'UPC', 'gtin');
  if (upc) specifics.push({ name: 'UPC', values: [upc] });
  const ean = pick(ids, 'ean', 'EAN');
  if (ean) specifics.push({ name: 'EAN', values: [ean] });

  const byName = new Map<string, Set<string>>();
  for (const opts of variantOptions) {
    for (const [name, value] of Object.entries(opts ?? {})) {
      const n = name.trim();
      if (!n || specifics.some((s) => s.name.toLowerCase() === n.toLowerCase())) continue;
      if (!byName.has(n)) byName.set(n, new Set());
      if (value !== null && value !== undefined && String(value).trim()) byName.get(n)!.add(String(value).trim());
    }
  }
  for (const [name, values] of byName) specifics.push({ name, values: [...values] });
  return specifics;
}

/** A draft as the checklist and the eBay CSV need it. */
export interface EbayDraft extends ListingFields {
  id?: string;
  title: string | null;
  description: string | null;
  listPriceCents: number | null;
  currency: string | null;
  imageUrls: string[] | null;
  itemSpecifics: ItemSpecific[];
}

export interface ReadinessItem {
  key: string;
  label: string;
  ok: boolean;
  /** What to do when it isn't done yet. */
  hint?: string;
}

export const EBAY_TITLE_LIMIT = 80;
export const EBAY_MAX_IMAGES = 24;

/** The "Ready for eBay" checklist: every field eBay's bulk upload requires. */
export function checkEbayReadiness(d: EbayDraft): ReadinessItem[] {
  const title = (d.title ?? '').trim();
  const images = d.imageUrls ?? [];
  const brand = d.itemSpecifics.find((s) => s.name.toLowerCase() === 'brand');
  return [
    {
      key: 'title',
      label: 'Title',
      ok: title.length > 0 && title.length <= EBAY_TITLE_LIMIT,
      hint: title.length > EBAY_TITLE_LIMIT ? `Shorten to ${EBAY_TITLE_LIMIT} characters` : 'Add a title',
    },
    { key: 'description', label: 'Description', ok: (d.description ?? '').trim().length > 0, hint: 'Add a description' },
    { key: 'price', label: 'Price', ok: (d.listPriceCents ?? 0) > 0, hint: 'Set a price above 0' },
    {
      key: 'images',
      label: 'Photos',
      ok: images.length > 0 && images.length <= EBAY_MAX_IMAGES,
      hint: images.length > EBAY_MAX_IMAGES ? `eBay takes up to ${EBAY_MAX_IMAGES}` : 'Keep at least one photo',
    },
    { key: 'category', label: 'Category', ok: /^\d+$/.test(d.categoryId ?? ''), hint: 'Enter the eBay category number' },
    { key: 'condition', label: 'Condition', ok: d.conditionId !== null, hint: 'Pick a condition' },
    { key: 'brand', label: 'Brand', ok: Boolean(brand && brand.values.length > 0), hint: 'Add Brand under item specifics (Unbranded is fine)' },
    { key: 'quantity', label: 'Quantity', ok: (d.quantity ?? 0) >= 1, hint: 'Set a quantity of 1 or more' },
    { key: 'shipping', label: 'Shipping policy', ok: Boolean(d.shippingPolicy), hint: 'Name your eBay shipping policy' },
    { key: 'returns', label: 'Return policy', ok: Boolean(d.returnPolicy), hint: 'Name your eBay return policy' },
    { key: 'handling', label: 'Handling time', ok: d.handlingDays !== null, hint: 'Set handling days' },
    {
      key: 'location',
      label: 'Item location',
      ok: Boolean(d.locationPostcode && d.locationCountry),
      hint: 'Add a postcode and country',
    },
  ];
}

export function missingCount(d: EbayDraft): number {
  return checkEbayReadiness(d).filter((i) => !i.ok).length;
}

/** eBay Seller Hub bulk-upload template header (US site, schema 1193). */
export const EBAY_ACTION_HEADER = '*Action(SiteID=US|Country=US|Currency=USD|Version=1193)';

const BASE_COLUMNS = [
  EBAY_ACTION_HEADER,
  'CustomLabel',
  '*Category',
  '*Title',
  '*ConditionID',
  'ConditionDescription',
  '*Description',
  'PicURL',
  '*Format',
  '*Duration',
  '*StartPrice',
  '*Quantity',
  'BestOfferEnabled',
  'MinimumBestOfferPrice',
] as const;

const TAIL_COLUMNS = [
  'ShippingProfileName',
  'ReturnProfileName',
  'PaymentProfileName',
  '*DispatchTimeMax',
  '*Location',
  'PostalCode',
  'Country',
] as const;

const money = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? '' : (cents / 100).toFixed(2);

/**
 * eBay bulk-upload CSV. Item specifics become `C:<name>` columns: the union of
 * names across the exported drafts, in first-seen order. Multiple values are
 * joined with `|`, as eBay's template expects.
 */
export function listingsToEbayCsv(drafts: EbayDraft[]): string {
  const specificNames: string[] = [];
  const seen = new Set<string>();
  for (const d of drafts) {
    for (const s of d.itemSpecifics) {
      const key = s.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        specificNames.push(s.name);
      }
    }
  }

  const header = [...BASE_COLUMNS, ...specificNames.map((n) => `C:${n}`), ...TAIL_COLUMNS];
  const rows = drafts.map((d) => {
    const specific = (name: string) =>
      d.itemSpecifics.find((s) => s.name.toLowerCase() === name.toLowerCase())?.values.join('|') ?? '';
    return [
      'Add',
      d.sku ?? '',
      d.categoryId ?? '',
      (d.title ?? '').slice(0, EBAY_TITLE_LIMIT),
      d.conditionId ?? '',
      d.conditionNote ?? '',
      d.description ?? '',
      (d.imageUrls ?? []).slice(0, EBAY_MAX_IMAGES).join('|'),
      d.format,
      d.duration || 'GTC',
      money(d.listPriceCents),
      d.quantity ?? '',
      d.bestOfferEnabled ? '1' : '0',
      d.bestOfferEnabled ? money(d.bestOfferMinCents) : '',
      ...specificNames.map(specific),
      d.shippingPolicy ?? '',
      d.returnPolicy ?? '',
      d.paymentPolicy ?? '',
      d.handlingDays ?? '',
      // *Location is free text on eBay; the postcode is the most reliable value we have.
      d.locationPostcode ?? '',
      d.locationPostcode ?? '',
      d.locationCountry ?? '',
    ];
  });
  return toCsv(header, rows);
}
