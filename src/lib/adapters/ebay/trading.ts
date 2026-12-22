/**
 * eBay Trading API: GetMyeBaySelling.
 *
 * The one call that lists everything a seller has on eBay (active, sold and
 * unsold), however it was listed, with watcher counts. It is an XML API but
 * accepts the same OAuth user token the Sell APIs use, sent in the
 * X-EBAY-API-IAF-TOKEN header (Docs/EBAY_ACCOUNT_SYNC_PLAN.md §3).
 */

import { child, childrenOf, parseXml, textOf, type XmlNode } from './xml';

export type SellingList = 'active' | 'sold' | 'unsold';

export interface EbaySellingItem {
  itemId: string;
  sku: string | null;
  title: string;
  /** Status implied by the list the item came from. */
  status: SellingList;
  listingType: string | null;
  viewUrl: string | null;
  imageUrl: string | null;
  priceCents: number | null;
  currency: string;
  quantityAvailable: number | null;
  quantitySold: number;
  watchCount: number;
  bidCount: number;
  bestOfferCount: number;
  startTime: string | null;
  endTime: string | null;
}

export interface SellingPage {
  items: EbaySellingItem[];
  page: number;
  totalPages: number;
  totalEntries: number;
}

export const TRADING_COMPATIBILITY_LEVEL = '1193';
export const SOLD_UNSOLD_WINDOW_DAYS = 60;
export const ENTRIES_PER_PAGE = 200;

export class EbayTradingError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    /** The token was rejected: the seller has to reconnect eBay. */
    readonly needsReconnect = false,
    /** Worth trying again later (rate limit or a temporary eBay problem). */
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'EbayTradingError';
  }
}

/** Trading API error codes that mean "this token is no longer valid". */
const AUTH_ERROR_CODES = new Set(['931', '932', '21916984', '21917053']);
/** Call-limit errors. */
const RATE_LIMIT_CODES = new Set(['218050']);

const LIST_ELEMENT: Record<SellingList, string> = {
  active: 'ActiveList',
  sold: 'SoldList',
  unsold: 'UnsoldList',
};

export function tradingUrl(environment: 'sandbox' | 'production'): string {
  // EBAY_TRADING_URL lets tests and local demos point at a stand-in server.
  return (
    process.env.EBAY_TRADING_URL ||
    (environment === 'sandbox' ? 'https://api.sandbox.ebay.com/ws/api.dll' : 'https://api.ebay.com/ws/api.dll')
  );
}

/** Request body for one page of one list. Lists that aren't asked for aren't returned. */
export function buildGetMyeBaySellingRequest(list: SellingList, page: number, perPage = ENTRIES_PER_PAGE): string {
  const days = list === 'active' ? '' : `<DurationInDays>${SOLD_UNSOLD_WINDOW_DAYS}</DurationInDays>`;
  const el = LIST_ELEMENT[list];
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents">` +
    `<${el}><Include>true</Include>${days}` +
    `<Pagination><EntriesPerPage>${perPage}</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination>` +
    `</${el}>` +
    `<DetailLevel>ReturnAll</DetailLevel>` +
    `</GetMyeBaySellingRequest>`
  );
}

const toInt = (s: string | undefined, fallback = 0): number => {
  if (s === undefined) return fallback;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : fallback;
};

function toCents(node: XmlNode | undefined): { cents: number | null; currency: string | null } {
  const text = node?.text;
  if (!text) return { cents: null, currency: null };
  const n = Number(text);
  return { cents: Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null, currency: node?.attrs.currencyID ?? null };
}

/** Add an ISO-8601 duration such as P6DT23H59M13S to a timestamp. Null when either is unreadable. */
export function addIsoDuration(asOf: string | undefined, duration: string | undefined): string | null {
  if (!asOf || !duration) return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration);
  const base = Date.parse(asOf);
  if (!m || Number.isNaN(base)) return null;
  const [d, h, min, sec] = [m[1], m[2], m[3], m[4]].map((v) => Number(v ?? 0));
  return new Date(base + (((d * 24 + h) * 60 + min) * 60 + sec) * 1000).toISOString();
}

function parseItem(item: XmlNode, status: SellingList, txn?: XmlNode, asOf?: string): EbaySellingItem | null {
  const itemId = textOf(item, 'ItemID');
  if (!itemId) return null;

  const sellingStatus = child(item, 'SellingStatus');
  const priceNode =
    child(sellingStatus, 'CurrentPrice') ??
    child(txn, 'TransactionPrice') ??
    child(item, 'BuyItNowPrice') ??
    child(item, 'StartPrice');
  const { cents, currency } = toCents(priceNode);

  const quantity = toInt(textOf(item, 'Quantity'), 0);
  const quantitySold = toInt(textOf(sellingStatus, 'QuantitySold'), toInt(textOf(txn, 'QuantityPurchased'), 0));
  const availableText = textOf(item, 'QuantityAvailable');
  const quantityAvailable =
    availableText !== undefined ? toInt(availableText) : textOf(item, 'Quantity') !== undefined ? Math.max(0, quantity - quantitySold) : null;

  const picture = textOf(item, 'PictureDetails', 'GalleryURL') ?? textOf(item, 'PictureDetails', 'PictureURL');

  return {
    itemId,
    sku: textOf(item, 'SKU') ?? null,
    title: textOf(item, 'Title') ?? '',
    status,
    listingType: textOf(item, 'ListingType') ?? null,
    viewUrl: textOf(item, 'ListingDetails', 'ViewItemURL') ?? null,
    imageUrl: picture ?? null,
    priceCents: cents,
    currency: (currency ?? textOf(item, 'Currency') ?? 'USD').slice(0, 3).toUpperCase(),
    quantityAvailable,
    quantitySold,
    watchCount: toInt(textOf(item, 'WatchCount')),
    bidCount: toInt(textOf(sellingStatus, 'BidCount')),
    bestOfferCount: toInt(textOf(item, 'BestOfferDetails', 'BestOfferCount')),
    startTime: textOf(item, 'ListingDetails', 'StartTime') ?? null,
    // Real eBay omits EndTime on active listings and sends TimeLeft (a duration) instead.
    // Good-til-cancelled listings renew themselves, so their TimeLeft is not an end date.
    endTime:
      textOf(item, 'ListingDetails', 'EndTime') ??
      (status === 'active' && textOf(item, 'ListingDuration') !== 'GTC' ? addIsoDuration(asOf, textOf(item, 'TimeLeft')) : null),
  };
}

/**
 * Read any Trading API response and throw EbayTradingError when eBay reports a failure.
 * Returns the root element. Shared by every Trading call (selling list, messages, ...).
 */
export function parseTradingResponse(xml: string): XmlNode {
  let root: XmlNode;
  try {
    root = parseXml(xml);
  } catch (err) {
    throw new EbayTradingError(`eBay returned a response we couldn't read: ${(err as Error).message}`, null, false, true);
  }

  const ack = textOf(root, 'Ack');
  const errors = childrenOf(root, 'Errors');
  if (ack === 'Failure' || (ack !== 'Success' && ack !== 'Warning' && ack !== 'PartialFailure' && errors.length > 0)) {
    const first = errors.find((e) => textOf(e, 'SeverityCode') !== 'Warning') ?? errors[0];
    const code = textOf(first, 'ErrorCode') ?? null;
    const message = textOf(first, 'LongMessage') ?? textOf(first, 'ShortMessage') ?? 'eBay rejected the request';
    throw new EbayTradingError(
      code ? `eBay error ${code}: ${message}` : `eBay error: ${message}`,
      code,
      code !== null && AUTH_ERROR_CODES.has(code),
      code !== null && RATE_LIMIT_CODES.has(code),
    );
  }
  return root;
}

/** Parse a GetMyeBaySelling response for one list. Throws EbayTradingError on an eBay failure. */
export function parseGetMyeBaySelling(xml: string, list: SellingList, requestedPage = 1): SellingPage {
  const root = parseTradingResponse(xml);

  const asOf = textOf(root, 'Timestamp');
  const container = child(root, LIST_ELEMENT[list]);
  const items: EbaySellingItem[] = [];

  if (list === 'sold') {
    // Sold items arrive as transactions, either bare or wrapped in an Order.
    const txns: XmlNode[] = [];
    for (const ot of childrenOf(container, 'OrderTransactionArray', 'OrderTransaction')) {
      const t = child(ot, 'Transaction');
      if (t) txns.push(t);
      txns.push(...childrenOf(ot, 'Order', 'TransactionArray', 'Transaction'));
    }
    const byId = new Map<string, EbaySellingItem>();
    for (const t of txns) {
      const parsed = parseItem(child(t, 'Item') ?? t, 'sold', t, asOf);
      if (!parsed) continue;
      const seen = byId.get(parsed.itemId);
      // The same item can sell in several transactions: keep the larger count.
      if (!seen || parsed.quantitySold > seen.quantitySold) byId.set(parsed.itemId, parsed);
    }
    items.push(...byId.values());
  } else {
    for (const it of childrenOf(container, 'ItemArray', 'Item')) {
      const parsed = parseItem(it, list, undefined, asOf);
      if (parsed) items.push(parsed);
    }
  }

  return {
    items,
    page: requestedPage,
    totalPages: Math.max(1, toInt(textOf(container, 'PaginationResult', 'TotalNumberOfPages'), 1)),
    totalEntries: toInt(textOf(container, 'PaginationResult', 'TotalNumberOfEntries'), items.length),
  };
}

export interface TradingCallOptions {
  accessToken: string;
  environment: 'sandbox' | 'production';
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface FetchSellingOptions extends TradingCallOptions {
  list: SellingList;
  page: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A stuck connection must not hold up the scheduled run, which works through sellers in turn. */
export const EBAY_TIMEOUT_MS = 20_000;

const unreachable = () => new EbayTradingError("Couldn't reach eBay", null, false, true);

/** fetch with a time limit; no answer at all becomes a retryable eBay error. */
export async function ebayFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(EBAY_TIMEOUT_MS) });
  } catch {
    throw unreachable();
  }
}

/**
 * POST one Trading API call and return the response text. Retries once on a 429 or 5xx.
 * A 401/403 means the token is no longer accepted. A failure Ack still arrives as HTTP 200
 * with the reason in the XML, so the caller runs the text through parseTradingResponse.
 */
export async function postTradingCall(callName: string, body: string, opts: TradingCallOptions): Promise<string> {
  const { accessToken, environment, fetchImpl = fetch, sleep = defaultSleep } = opts;

  for (let attempt = 1; ; attempt++) {
    const res = await ebayFetch(fetchImpl, tradingUrl(environment), {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml',
        'X-EBAY-API-COMPATIBILITY-LEVEL': TRADING_COMPATIBILITY_LEVEL,
        'X-EBAY-API-CALL-NAME': callName,
        'X-EBAY-API-SITEID': '0',
        'X-EBAY-API-IAF-TOKEN': accessToken,
      },
      body,
    });

    if (res.status === 401 || res.status === 403) {
      throw new EbayTradingError(`eBay refused the access token (HTTP ${res.status})`, String(res.status), true);
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt < 2) {
        await sleep(500);
        continue;
      }
      throw new EbayTradingError(`eBay is unavailable right now (HTTP ${res.status})`, String(res.status), false, true);
    }
    try {
      return await res.text();
    } catch {
      throw unreachable();
    }
  }
}

/** Fetch one page of one list. Retries once on a 429 or 5xx from eBay. */
export async function fetchSellingPage(opts: FetchSellingOptions): Promise<SellingPage> {
  const text = await postTradingCall('GetMyeBaySelling', buildGetMyeBaySellingRequest(opts.list, opts.page), opts);
  return parseGetMyeBaySelling(text, opts.list, opts.page);
}
