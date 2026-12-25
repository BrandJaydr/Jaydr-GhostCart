/**
 * AliExpress links: resolve share/short links to a product id, and read the
 * public product page for the fields it serves without an API key.
 *
 * What the public page provides (verified 2026-12 against a live listing):
 * product id, title (og:title) and the full image gallery (imagePathList).
 * Price, variations, stock and description are loaded by AliExpress's own
 * front-end from a bot-protected endpoint, so they are NOT read here — they
 * come from the official Dropshipping API when it is configured.
 *
 * This module never attempts to pass AliExpress's verification challenges.
 * If AliExpress answers with one, the import fails with a clear message.
 */

export type LinkFetch = (input: string, init?: RequestInit) => Promise<Response>;

export class AliExpressLinkError extends Error {
  constructor(
    readonly kind: 'invalid_url' | 'not_found' | 'blocked' | 'network' | 'too_many_redirects',
    message: string,
  ) {
    super(message);
    this.name = 'AliExpressLinkError';
  }
}

const BROWSER_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};

const MAX_REDIRECTS = 10;

/** True for any AliExpress web host (aliexpress.com, .us, .ru, regional subdomains, short links). */
export function isAliExpressHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return /(^|\.)aliexpress\.(com|us|ru)$/.test(h) || /(^|\.)aliexpress\.[a-z]{2,3}(\.[a-z]{2})?$/.test(h);
}

/** Short/share hosts whose URLs carry no product id until redirected. */
export function isShortLinkHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'a.aliexpress.com' || h === 's.click.aliexpress.com' || h === 'click.aliexpress.com';
}

/**
 * Extract the numeric product id from a full AliExpress product URL.
 * Accepts /item/<id>.html, /i/<id>.html, /item/xxx/<id>.html, and
 * ?productId=<id>. Returns null when the URL holds no product id.
 */
export function productIdFromUrl(input: string): string | null {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return null;
  }
  if (!isAliExpressHost(u.hostname)) return null;
  const path = u.pathname.match(/\/(?:item|i)\/(?:[^/]+\/)?(\d{8,})(?:\.html)?(?:\/|$)/i);
  if (path) return path[1];
  const q = u.searchParams.get('productId') ?? u.searchParams.get('product_id');
  if (q && /^\d{8,}$/.test(q)) return q;
  return null;
}

/** Canonical product URL used as the stable source_url (dedupes share links). */
export function canonicalProductUrl(productId: string): string {
  return `https://www.aliexpress.com/item/${productId}.html`;
}

/** Minimal cookie jar: AliExpress redirects through cookie-sync pages. */
class CookieJar {
  private cookies = new Map<string, string>();
  store(res: Response) {
    const list =
      typeof (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (res.headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
        : [];
    for (const line of list) {
      const pair = line.split(';', 1)[0];
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

/** GET with manual redirect handling + cookies, restricted to AliExpress hosts. */
async function followAliExpress(
  start: string,
  fetcher: LinkFetch,
  stopWhen?: (url: string) => boolean,
): Promise<{ url: string; res: Response | null }> {
  const jar = new CookieJar();
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (stopWhen?.(url)) return { url, res: null };
    const host = new URL(url).hostname;
    if (!isAliExpressHost(host)) {
      throw new AliExpressLinkError('invalid_url', `Link left AliExpress (${host})`);
    }
    let res: Response;
    try {
      res = await fetcher(url, {
        redirect: 'manual',
        headers: { ...BROWSER_HEADERS, ...(jar.header() ? { cookie: jar.header() } : {}) },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new AliExpressLinkError('network', 'Could not reach AliExpress');
    }
    jar.store(res);
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url).toString();
      continue;
    }
    return { url, res };
  }
  throw new AliExpressLinkError('too_many_redirects', 'AliExpress redirected too many times');
}

/**
 * Turn any AliExpress link (full, mobile, regional, or a.aliexpress.com share
 * link) into a product id. Short links are resolved by following redirects
 * until a URL carrying the product id appears.
 */
export async function resolveAliExpressProductId(input: string, fetcher: LinkFetch = fetch): Promise<string> {
  const trimmed = input.trim();
  const direct = productIdFromUrl(trimmed);
  if (direct) return direct;

  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    throw new AliExpressLinkError('invalid_url', 'Paste a full AliExpress product link (https://…)');
  }
  if (!isAliExpressHost(u.hostname)) {
    throw new AliExpressLinkError('invalid_url', 'That is not an AliExpress link');
  }

  const { url } = await followAliExpress(trimmed, fetcher, (current) => productIdFromUrl(current) !== null);
  const id = productIdFromUrl(url);
  if (!id) throw new AliExpressLinkError('not_found', 'This AliExpress link does not point to a product');
  return id;
}

export interface PublicProductPage {
  productId: string;
  title: string;
  images: string[];
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function httpsUrl(src: string): string | null {
  const s = src.startsWith('//') ? `https:${src}` : src;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Parse the fields the public product page serves. Exported for tests. */
export function parsePublicProductPage(html: string, productId: string): PublicProductPage {
  if (/x5secdata|\/_____tmd_____\/punish|punish-component|baxia-dialog/i.test(html)) {
    throw new AliExpressLinkError(
      'blocked',
      'AliExpress is asking for a verification check (usually after several requests in a row). Wait a minute and try again, or configure the AliExpress API for reliable imports.',
    );
  }

  const og = html.match(/<meta[^>]+property="og:title"[^>]*content="([^"]*)"/i)
    ?? html.match(/<meta[^>]+content="([^"]*)"[^>]*property="og:title"/i);
  const title = og
    ? decodeEntities(og[1]).replace(/\s*-\s*AliExpress(?:\s+\d+)?\s*$/i, '').trim()
    : '';

  const images: string[] = [];
  const list = html.match(/"imagePathList"\s*:\s*(\[[^\]]*\])/);
  if (list) {
    try {
      for (const item of JSON.parse(list[1]) as unknown[]) {
        const url = typeof item === 'string' ? httpsUrl(item) : null;
        if (url && !images.includes(url)) images.push(url);
      }
    } catch {
      /* fall through to og:image */
    }
  }
  if (images.length === 0) {
    const ogImage = html.match(/<meta[^>]+property="og:image"[^>]*content="([^"]*)"/i);
    const url = ogImage ? httpsUrl(decodeEntities(ogImage[1])) : null;
    if (url) images.push(url);
  }

  if (!title && images.length === 0) {
    throw new AliExpressLinkError('not_found', 'AliExpress did not return this product (removed or unavailable)');
  }
  return { productId, title, images };
}

/** Fetch and parse the public product page for a product id. */
export async function fetchPublicProductPage(productId: string, fetcher: LinkFetch = fetch): Promise<PublicProductPage> {
  const { res } = await followAliExpress(canonicalProductUrl(productId), fetcher);
  if (!res || !res.ok) {
    throw new AliExpressLinkError('not_found', `AliExpress returned HTTP ${res?.status ?? 'error'} for this product`);
  }
  return parsePublicProductPage(await res.text(), productId);
}
