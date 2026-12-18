import type {ISupplierAdapter} from '../supplier.interface';
import type {CanonicalProduct, CanonicalVariant} from '@/lib/types/canonical';
import {normalizeAvailability,priceToMinorUnits} from '../normalize';
import {AliExpressSearchClient,AliExpressSearchError,type AliExpressProductRecord,type AliExpressSku} from './search';
import {
  canonicalProductUrl,
  fetchPublicProductPage,
  isAliExpressHost,
  resolveAliExpressProductId,
  type LinkFetch,
  type PublicProductPage,
} from './link';

export interface AliExpressAdapterOptions {
  client?: AliExpressSearchClient;
  fetchProductById?: (id: string) => Promise<AliExpressProductRecord>;
  /** HTTP client for link resolution / public page (tests inject a fake). */
  linkFetch?: LinkFetch;
  /** Override API-credential detection (tests). */
  apiConfigured?: boolean;
}

function productUrl(s: string) {
  try { return isAliExpressHost(new URL(s).hostname); }
  catch { return false; }
}

/** Values copied from .env.example ("your-app-key-here") count as unset. */
function realEnv(name: string): boolean {
  const v = (process.env[name] ?? '').trim();
  return v !== '' && !/^your[-_]/i.test(v) && !/^REPLACE/i.test(v);
}

/** Official Dropshipping API credentials present? */
export function aliExpressApiConfigured(): boolean {
  return ['ALIEXPRESS_APP_KEY', 'ALIEXPRESS_APP_SECRET', 'ALIEXPRESS_ACCESS_TOKEN', 'ALIEXPRESS_REFRESH_TOKEN'].every(realEnv);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The DS API returns image lists as arrays or as one ';'-joined string. */
function splitImages(list: string[]): string[] {
  const out: string[] = [];
  for (const entry of list) {
    for (const part of entry.split(';')) {
      const url = part.trim().replace(/^\/\//, 'https://');
      if (url && !out.includes(url)) out.push(url);
    }
  }
  return out;
}

/** SKU property list → { optionName: value } in display order. */
function skuOptions(sku: AliExpressSku): Record<string, string> {
  const raw = sku.raw;
  const container = raw.ae_sku_property_dtos;
  const props: unknown[] = Array.isArray(container)
    ? container
    : isRecord(container) && Array.isArray(container.ae_sku_property_d_t_o)
      ? container.ae_sku_property_d_t_o
      : isRecord(container) && Array.isArray(container.ae_sku_property_dto)
        ? container.ae_sku_property_dto
        : sku.properties;
  const options: Record<string, string> = {};
  props.filter(isRecord).forEach((p, i) => {
    const name = String(p.sku_property_name ?? p.property_name ?? p.name ?? (props.length > 1 ? `Option ${i + 1}` : 'Option')).trim();
    const value = String(p.property_value_definition_name ?? p.sku_property_value ?? p.property_value ?? p.value ?? '').trim();
    if (name && value) options[name] = value;
  });
  return options;
}

function skuImage(sku: AliExpressSku): string | null {
  const raw = sku.raw;
  const container = raw.ae_sku_property_dtos;
  const props: unknown[] = Array.isArray(container)
    ? container
    : isRecord(container) && Array.isArray(container.ae_sku_property_d_t_o) ? container.ae_sku_property_d_t_o : [];
  const fromProp = props.filter(isRecord).map((p) => p.sku_image).find((v): v is string => typeof v === 'string' && !!v);
  const url = sku.images[0] ?? (typeof raw.sku_image === 'string' ? raw.sku_image : undefined) ?? fromProp;
  return url ? url.replace(/^\/\//, 'https://') : null;
}

export function toVariants(skus: AliExpressSku[], fallbackCurrency: string): CanonicalVariant[] {
  return skus.map((sku) => ({
    sku: String(sku.raw.sku_attr ?? sku.skuId),
    options: skuOptions(sku),
    priceCents: priceToMinorUnits(String(sku.price ?? sku.raw.offer_sale_price ?? sku.raw.sku_price ?? '')),
    currency: (sku.currency || fallbackCurrency || 'USD').toUpperCase(),
    stock: sku.stock,
    imageUrl: skuImage(sku),
  }));
}

function stripHtml(value: string): string {
  return value
    .replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalize(r: AliExpressProductRecord, tenantId: string, url: string): CanonicalProduct {
  const raw = r.raw;
  const base = (raw.ae_item_base_info_dto && typeof raw.ae_item_base_info_dto === 'object'
    ? raw.ae_item_base_info_dto : {}) as Record<string, unknown>;
  const images = splitImages(r.images);
  const productPrice = priceToMinorUnits(String(
    base.target_sale_price ?? raw.target_sale_price ?? raw.sale_price ??
    raw.offer_sale_price ?? raw.price ?? '',
  ));
  const skuPrices = r.skus
    .map((sku) => priceToMinorUnits(String(sku.price ?? sku.raw.offer_sale_price ?? sku.raw.sku_price ?? '')))
    .filter((price): price is number => price !== null)
    .sort((a, b) => a - b);
  const price = productPrice ?? skuPrices[0] ?? 0;
  const explicitStatus = raw.product_status_type;
  const availabilityValue = r.skus.some((sku) => (sku.stock ?? 0) > 0)
    ? 'in_stock'
    : r.skus.length > 0 && r.skus.every((sku) => sku.stock !== null && sku.stock <= 0)
      ? 'out_of_stock'
      : String(explicitStatus ?? '');
  const currency = String(base.target_sale_price_currency ?? raw.target_sale_price_currency ??
      raw.sale_price_currency ?? r.skus.find((sku) => sku.currency)?.currency ?? 'USD').toUpperCase();
  const variants = toVariants(r.skus, currency);
  return {
    id: `aliexpress_${r.productId}`,
    tenantId,
    title: r.title || 'AliExpress product',
    description: stripHtml(r.description),
    identifiers: { product_id: r.productId, ...(r.skus[0] ? { sku: r.skus[0].skuId } : {}) },
    primaryImageUrl: images[0] ?? null,
    additionalImageUrls: images.slice(1),
    supplierPriceCents: price,
    currency,
    availability: normalizeAvailability(availabilityValue),
    sourceUrl: url,
    supplierId: 'aliexpress',
    rawSourceMetadata: { adapter: 'aliexpress', mode: 'api', productId: r.productId, detail: raw, variations: r.skus },
    variants: variants.length > 1 || Object.keys(variants[0]?.options ?? {}).length > 0 ? variants : [],
    confidence: [
      { field: 'title', score: r.title ? 1 : 0, warnings: r.title ? [] : ['Product title missing'] },
      { field: 'description', score: r.description ? 1 : .4, warnings: r.description ? [] : ['Description missing'] },
      { field: 'primary_image_url', score: images.length ? 1 : 0, warnings: images.length ? [] : ['No images returned'] },
      { field: 'supplier_price_cents', score: price ? 1 : 0, warnings: price ? [] : ['No price returned'] },
      { field: 'variations', score: r.skus.length ? 1 : .5, warnings: r.skus.length ? [] : ['No SKU variations returned'] },
    ],
    importedAt: new Date().toISOString(),
    lastRefreshedAt: null,
  };
}

const NEEDS_API = 'Not available from the public AliExpress page — configure the AliExpress API or enter it during review';

/** Link-only import: what the public product page provides. */
export function normalizePublicPage(page: PublicProductPage, tenantId: string): CanonicalProduct {
  return {
    id: `aliexpress_${page.productId}`,
    tenantId,
    title: page.title || `AliExpress product ${page.productId}`,
    description: '',
    identifiers: { product_id: page.productId },
    primaryImageUrl: page.images[0] ?? null,
    additionalImageUrls: page.images.slice(1),
    supplierPriceCents: 0,
    currency: 'USD',
    availability: 'unknown',
    sourceUrl: canonicalProductUrl(page.productId),
    supplierId: 'aliexpress',
    rawSourceMetadata: { adapter: 'aliexpress', mode: 'public_page', productId: page.productId, images: page.images },
    variants: [],
    confidence: [
      { field: 'title', score: page.title ? 1 : 0, warnings: page.title ? [] : ['Product title missing'] },
      { field: 'primary_image_url', score: page.images.length ? 1 : 0, warnings: page.images.length ? [] : ['No images found'] },
      { field: 'description', score: 0.3, warnings: [NEEDS_API] },
      { field: 'supplier_price_cents', score: 0, warnings: [NEEDS_API] },
      { field: 'variations', score: 0.3, warnings: [NEEDS_API] },
      { field: 'availability', score: 0.3, warnings: [NEEDS_API] },
    ],
    importedAt: new Date().toISOString(),
    lastRefreshedAt: null,
  };
}

export class AliExpressSupplierAdapter implements ISupplierAdapter {
  readonly adapterId = 'aliexpress';
  private client?: AliExpressSearchClient;
  private fetchById?: AliExpressAdapterOptions['fetchProductById'];

  private linkFetch?: LinkFetch;
  private apiConfigured?: boolean;

  constructor(o: AliExpressAdapterOptions = {}) {
    this.client = o.client;
    this.fetchById = o.fetchProductById;
    this.linkFetch = o.linkFetch;
    this.apiConfigured = o.apiConfigured;
  }

  private getClient() {
    return this.client ?? (this.client = new AliExpressSearchClient());
  }

  async validateConnection() {
    try {
      await this.getClient().searchText('test', 1, 1);
      return { valid: true };
    } catch (e) {
      return { valid: false, reason: e instanceof Error ? e.message : 'AliExpress connection failed' };
    }
  }

  /**
   * Import from any AliExpress link (full, mobile, regional or a.aliexpress.com
   * share link) or, with the API configured, a search keyword.
   *
   * - API configured: full product — every variation with price/stock/image,
   *   all gallery images, description.
   * - No API: title + full image gallery from the public product page; price
   *   and variations are flagged for the merchant to fill in during review.
   */
  async importProduct(url: string, tenantId: string) {
    const input = url.trim();
    const useApi = this.apiConfigured ?? aliExpressApiConfigured();

    if (!productUrl(input)) {
      if (!useApi && !this.fetchById) {
        throw new AliExpressSearchError('configuration', 'Paste an AliExpress product link. Keyword search needs the AliExpress API to be configured.');
      }
      const p = await this.getClient().searchText(input);
      const first = p.products[0];
      if (!first) throw new AliExpressSearchError('empty', 'AliExpress search returned no products');
      const id = String(first.product_id ?? '');
      const r = this.fetchById ? await this.fetchById(id) : await this.getClient().getProductDetail(id);
      return normalize(r, tenantId, canonicalProductUrl(r.productId));
    }

    const productId = await resolveAliExpressProductId(input, this.linkFetch);
    if (this.fetchById || useApi) {
      const canonical = canonicalProductUrl(productId);
      const r = this.fetchById ? await this.fetchById(productId) : await this.getClient().importProductUrl(canonical);
      return normalize(r, tenantId, canonical);
    }
    const page = await fetchPublicProductPage(productId, this.linkFetch);
    return normalizePublicPage(page, tenantId);
  }

  async fetchProduct(id: string, tenantId: string) {
    const key = id.replace(/^aliexpress_/, '');
    const r = this.fetchById ? await this.fetchById(key) : await this.getClient().getProductDetail(key);
    return normalize(r, tenantId, canonicalProductUrl(key));
  }
}

export const aliExpressAdapter = new AliExpressSupplierAdapter();
