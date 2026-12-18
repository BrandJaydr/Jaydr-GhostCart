import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AliExpressLinkError,
  canonicalProductUrl,
  fetchPublicProductPage,
  isAliExpressHost,
  parsePublicProductPage,
  productIdFromUrl,
  resolveAliExpressProductId,
  type LinkFetch,
} from '@/lib/adapters/aliexpress/link';
import {
  AliExpressSupplierAdapter,
  aliExpressApiConfigured,
  normalizePublicPage,
  toVariants,
} from '@/lib/adapters/aliexpress/adapter';
import type { AliExpressProductRecord } from '@/lib/adapters/aliexpress/search';
import { replaceVariants } from '@/lib/import/persist';

const ID = '3256808668191405';

/** Synthetic product page: the same markers AliExpress serves, none of its content. */
function pageHtml(opts: { title?: string; images?: string[]; ogImage?: string } = {}) {
  const title = opts.title ?? 'Canvas Tote &amp; Shoulder Bag - AliExpress 1524';
  const images = JSON.stringify(opts.images ?? [
    'https://ae-pic-a1.aliexpress-media.com/kf/a.jpg',
    '//ae-pic-a1.aliexpress-media.com/kf/b.jpg',
    'https://ae-pic-a1.aliexpress-media.com/kf/a.jpg',
    'http://insecure.example/c.jpg',
  ]);
  return `<!doctype html><html><head>
    <meta property="og:title" content="${title}" />
    ${opts.ogImage ? `<meta property="og:image" content="${opts.ogImage}" />` : ''}
    </head><body><script>window._d_c_ = { isCSR: true }; var data = {"imagePathList":${images}};</script></body></html>`;
}

function redirect(location: string, cookie?: string) {
  const headers = new Headers({ location });
  if (cookie) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

describe('AliExpress link parsing', () => {
  it('recognises AliExpress hosts and rejects look-alikes', () => {
    expect(isAliExpressHost('www.aliexpress.com')).toBe(true);
    expect(isAliExpressHost('a.aliexpress.com')).toBe(true);
    expect(isAliExpressHost('www.aliexpress.us')).toBe(true);
    expect(isAliExpressHost('pt.aliexpress.com')).toBe(true);
    expect(isAliExpressHost('aliexpress.com.evil.example')).toBe(false);
    expect(isAliExpressHost('notaliexpress.com')).toBe(false);
  });

  it.each([
    [`https://www.aliexpress.com/item/${ID}.html`, ID],
    [`https://www.aliexpress.us/item/${ID}.html?spm=a2g0o&gatewayAdapt=glo2usa`, ID],
    [`https://m.aliexpress.com/i/${ID}.html`, ID],
    [`https://www.aliexpress.com/item/some-slug/${ID}.html`, ID],
    [`https://www.aliexpress.com/p/detail.html?productId=${ID}`, ID],
    ['https://a.aliexpress.com/_mKeMeJp', null],
    [`https://www.example.com/item/${ID}.html`, null],
    ['not a url', null],
  ])('productIdFromUrl(%s) → %s', (url, expected) => {
    expect(productIdFromUrl(url)).toBe(expected);
  });

  it('builds one canonical URL per product', () => {
    expect(canonicalProductUrl(ID)).toBe(`https://www.aliexpress.com/item/${ID}.html`);
  });
});

describe('resolveAliExpressProductId', () => {
  it('returns the id from a full link without any network call', async () => {
    const fetcher = vi.fn<LinkFetch>();
    await expect(resolveAliExpressProductId(`https://www.aliexpress.com/item/${ID}.html`, fetcher)).resolves.toBe(ID);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('follows a share link through cookie-sync redirects and forwards cookies', async () => {
    const calls: { url: string; cookie: string | null }[] = [];
    const fetcher: LinkFetch = async (url, init) => {
      calls.push({ url, cookie: new Headers(init?.headers).get('cookie') });
      if (url.startsWith('https://a.aliexpress.com/')) {
        return redirect('https://login.aliexpress.com/sync?return=1', 'xman_us_f=abc; Path=/; Domain=.aliexpress.com');
      }
      if (url.startsWith('https://login.aliexpress.com/')) {
        return redirect(`https://www.aliexpress.us/item/${ID}.html?gatewayAdapt=glo2usa`);
      }
      throw new Error(`unexpected fetch ${url}`);
    };

    await expect(resolveAliExpressProductId('https://a.aliexpress.com/_mKeMeJp', fetcher)).resolves.toBe(ID);
    // Stops as soon as a URL carries the product id; the product page itself is not fetched.
    expect(calls.map((c) => new URL(c.url).hostname)).toEqual(['a.aliexpress.com', 'login.aliexpress.com']);
    expect(calls[1].cookie).toBe('xman_us_f=abc');
  });

  it('refuses links that redirect off AliExpress', async () => {
    const fetcher: LinkFetch = async () => redirect('https://evil.example/item/123456789.html');
    await expect(resolveAliExpressProductId('https://a.aliexpress.com/_x', fetcher)).rejects.toMatchObject({ kind: 'invalid_url' });
  });

  it('gives up after too many redirects', async () => {
    const fetcher: LinkFetch = async (url) => redirect(`${url}x`);
    await expect(resolveAliExpressProductId('https://a.aliexpress.com/_x', fetcher)).rejects.toMatchObject({ kind: 'too_many_redirects' });
  });

  it('reports a share link that lands on a non-product page', async () => {
    const fetcher: LinkFetch = async () => new Response('<html></html>', { status: 200 });
    await expect(resolveAliExpressProductId('https://a.aliexpress.com/_x', fetcher)).rejects.toMatchObject({ kind: 'not_found' });
  });

  it('maps fetch failures to a network error', async () => {
    const fetcher: LinkFetch = async () => { throw new TypeError('fetch failed'); };
    await expect(resolveAliExpressProductId('https://a.aliexpress.com/_x', fetcher)).rejects.toMatchObject({ kind: 'network' });
  });

  it('rejects input that is not an AliExpress URL', async () => {
    await expect(resolveAliExpressProductId('wireless earbuds', vi.fn())).rejects.toMatchObject({ kind: 'invalid_url' });
    await expect(resolveAliExpressProductId('https://www.amazon.com/dp/B000', vi.fn())).rejects.toMatchObject({ kind: 'invalid_url' });
  });
});

describe('parsePublicProductPage', () => {
  it('reads the title without the AliExpress suffix and the de-duplicated https gallery', () => {
    const page = parsePublicProductPage(pageHtml(), ID);
    expect(page.title).toBe('Canvas Tote & Shoulder Bag');
    expect(page.images).toEqual([
      'https://ae-pic-a1.aliexpress-media.com/kf/a.jpg',
      'https://ae-pic-a1.aliexpress-media.com/kf/b.jpg',
    ]);
  });

  it('falls back to og:image when the gallery is missing', () => {
    const page = parsePublicProductPage(pageHtml({ images: [], ogImage: 'https://ae01.alicdn.com/kf/main.jpg' }), ID);
    expect(page.images).toEqual(['https://ae01.alicdn.com/kf/main.jpg']);
  });

  it.each(['x5secdata', '/_____tmd_____/punish', 'punish-component', 'baxia-dialog'])(
    'detects the verification page marker %s',
    (marker) => {
      expect(() => parsePublicProductPage(`<html>${marker}</html>`, ID)).toThrow(AliExpressLinkError);
      try { parsePublicProductPage(`<html>${marker}</html>`, ID); } catch (e) { expect((e as AliExpressLinkError).kind).toBe('blocked'); }
    },
  );

  it('treats a page with no title and no images as not found', () => {
    expect(() => parsePublicProductPage('<html><head></head></html>', ID)).toThrow(/removed or unavailable/);
  });

  it('fetchPublicProductPage reports HTTP errors', async () => {
    const fetcher: LinkFetch = async () => new Response('gone', { status: 404 });
    await expect(fetchPublicProductPage(ID, fetcher)).rejects.toMatchObject({ kind: 'not_found' });
  });
});

describe('AliExpressSupplierAdapter link import', () => {
  afterEach(() => vi.unstubAllEnvs());

  const shareLinkFetch: LinkFetch = async (url) => {
    if (url.startsWith('https://a.aliexpress.com/')) return redirect(`https://www.aliexpress.com/item/${ID}.html`);
    if (url === canonicalProductUrl(ID)) return new Response(pageHtml(), { status: 200 });
    throw new Error(`unexpected fetch ${url}`);
  };

  it('without API keys imports title and gallery from the public page and flags the rest', async () => {
    const adapter = new AliExpressSupplierAdapter({ linkFetch: shareLinkFetch, apiConfigured: false });
    const p = await adapter.importProduct('  https://a.aliexpress.com/_mKeMeJp  ', 'tenant-1');
    expect(p.title).toBe('Canvas Tote & Shoulder Bag');
    expect(p.sourceUrl).toBe(canonicalProductUrl(ID));
    expect(p.primaryImageUrl).toBe('https://ae-pic-a1.aliexpress-media.com/kf/a.jpg');
    expect(p.additionalImageUrls).toHaveLength(1);
    expect(p.supplierPriceCents).toBe(0);
    expect(p.availability).toBe('unknown');
    expect(p.variants).toEqual([]);
    expect(p.rawSourceMetadata.mode).toBe('public_page');
    const priceConfidence = p.confidence.find((c) => c.field === 'supplier_price_cents');
    expect(priceConfidence?.warnings[0]).toMatch(/configure the AliExpress API/);
  });

  it('with the API imports every variation, price, stock and image', async () => {
    const record: AliExpressProductRecord = {
      productId: ID,
      title: 'Canvas Tote',
      description: '<p>Roomy &amp; light</p>',
      images: ['https://img.example/1.jpg;https://img.example/2.jpg;//img.example/3.jpg'],
      raw: { ae_item_base_info_dto: { subject: 'Canvas Tote' } },
      skus: [
        {
          skuId: '1001', properties: [], price: '12.40', currency: 'USD', stock: 5, images: [],
          raw: {
            sku_attr: '14:193#Black;5:100',
            ae_sku_property_dtos: { ae_sku_property_d_t_o: [
              { sku_property_name: 'Color', property_value_definition_name: 'Black', sku_image: '//img.example/black.jpg' },
              { sku_property_name: 'Size', sku_property_value: 'M' },
            ] },
          },
        },
        {
          skuId: '1002', properties: [], price: '13.10', currency: 'USD', stock: 0, images: ['https://img.example/white.jpg'],
          raw: {
            sku_attr: '14:29#White;5:100',
            ae_sku_property_dtos: { ae_sku_property_d_t_o: [
              { sku_property_name: 'Color', sku_property_value: 'White' },
              { sku_property_name: 'Size', sku_property_value: 'M' },
            ] },
          },
        },
      ],
    };
    const fetchProductById = vi.fn(async () => record);
    const adapter = new AliExpressSupplierAdapter({ linkFetch: shareLinkFetch, fetchProductById });
    const p = await adapter.importProduct('https://a.aliexpress.com/_mKeMeJp', 'tenant-1');

    expect(fetchProductById).toHaveBeenCalledWith(ID);
    expect(p.rawSourceMetadata.mode).toBe('api');
    expect(p.description).toBe('Roomy & light');
    expect([p.primaryImageUrl, ...p.additionalImageUrls]).toEqual([
      'https://img.example/1.jpg', 'https://img.example/2.jpg', 'https://img.example/3.jpg',
    ]);
    expect(p.supplierPriceCents).toBe(1240);
    expect(p.availability).toBe('in_stock');
    expect(p.variants).toEqual([
      { sku: '14:193#Black;5:100', options: { Color: 'Black', Size: 'M' }, priceCents: 1240, currency: 'USD', stock: 5, imageUrl: 'https://img.example/black.jpg' },
      { sku: '14:29#White;5:100', options: { Color: 'White', Size: 'M' }, priceCents: 1310, currency: 'USD', stock: 0, imageUrl: 'https://img.example/white.jpg' },
    ]);
  });

  it('needs the API for keyword search', async () => {
    const adapter = new AliExpressSupplierAdapter({ apiConfigured: false });
    await expect(adapter.importProduct('canvas tote', 'tenant-1')).rejects.toMatchObject({ kind: 'configuration' });
  });

  it('treats .env.example placeholder credentials as not configured', () => {
    vi.stubEnv('ALIEXPRESS_APP_KEY', 'your-app-key-here');
    vi.stubEnv('ALIEXPRESS_APP_SECRET', 'your-app-secret');
    vi.stubEnv('ALIEXPRESS_ACCESS_TOKEN', 'REPLACE_ME');
    vi.stubEnv('ALIEXPRESS_REFRESH_TOKEN', '');
    expect(aliExpressApiConfigured()).toBe(false);
    vi.stubEnv('ALIEXPRESS_APP_KEY', '512345');
    vi.stubEnv('ALIEXPRESS_APP_SECRET', 'abc123');
    vi.stubEnv('ALIEXPRESS_ACCESS_TOKEN', 'tok');
    vi.stubEnv('ALIEXPRESS_REFRESH_TOKEN', 'ref');
    expect(aliExpressApiConfigured()).toBe(true);
  });

  it('normalizePublicPage names untitled products by id', () => {
    expect(normalizePublicPage({ productId: ID, title: '', images: ['https://x/1.jpg'] }, 't').title).toBe(`AliExpress product ${ID}`);
  });

  it('toVariants falls back to a generic option name and the product currency', () => {
    const [v] = toVariants([{ skuId: '9', properties: [{ property_value: 'Blue' }], price: '1.00', currency: null, stock: null, images: [], raw: {} }], 'eur');
    expect(v).toMatchObject({ sku: '9', options: { Option: 'Blue' }, currency: 'EUR', priceCents: 100, stock: null, imageUrl: null });
  });
});

describe('replaceVariants', () => {
  it('replaces the set, skips duplicate or empty SKUs and keeps order', async () => {
    const queries: { sql: string; params: unknown[] }[] = [];
    const client = { query: vi.fn(async (sql: string, params: unknown[]) => { queries.push({ sql, params }); return { rows: [] }; }) };
    await replaceVariants(client as never, 'tenant-1', 'product-1', [
      { sku: 'A', options: { Color: 'Black' }, priceCents: 100, currency: 'usd', stock: 2, imageUrl: null },
      { sku: 'A', options: { Color: 'Dup' }, priceCents: 1, currency: 'USD', stock: 0, imageUrl: null },
      { sku: '', options: {}, priceCents: null, currency: 'USD', stock: null, imageUrl: null },
      { sku: 'B', options: { Color: 'White' }, priceCents: null, currency: 'USD', stock: null, imageUrl: 'https://x/b.jpg' },
    ]);
    expect(queries[0].sql).toMatch(/DELETE FROM product_variants/);
    expect(queries[0].params).toEqual(['tenant-1', 'product-1']);
    const inserts = queries.slice(1);
    expect(inserts).toHaveLength(2);
    expect(inserts[0].params).toEqual(['tenant-1', 'product-1', 0, 'A', '{"Color":"Black"}', 100, 'USD', 2, null]);
    expect(inserts[1].params.slice(2, 4)).toEqual([1, 'B']);
  });

  it('clears variants when a re-import returns none', async () => {
    const client = { query: vi.fn(async () => ({ rows: [] })) };
    await replaceVariants(client as never, 't', 'p', []);
    expect(client.query).toHaveBeenCalledTimes(1);
  });
});
