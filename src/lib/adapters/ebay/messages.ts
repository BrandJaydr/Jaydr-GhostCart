/**
 * eBay Trading API: GetMyMessages, headers only.
 *
 * GhostCart only needs to know THAT a buyer wrote, never what they wrote, so
 * this asks for headers and the parser throws the sender and subject away: the
 * result type has no field that could carry them. The request and response
 * shapes come from eBay's documentation and have not been checked against a
 * real eBay response (see Docs/EBAY_ACCOUNT_SYNC_PLAN.md).
 */

import { childrenOf, textOf } from './xml';
import { parseTradingResponse, postTradingCall, type TradingCallOptions } from './trading';

export interface EbayMessageHeader {
  messageId: string;
  itemId: string | null;
  /** ISO time eBay says it arrived, or null when eBay didn't say. */
  receivedAt: string | null;
  read: boolean;
}

/** FolderID 0 is the seller's inbox. */
const INBOX_FOLDER_ID = '0';

/** Build the request body. `sinceIso` must be an ISO date so nothing else can reach the XML. */
export function buildGetMyMessagesRequest(sinceIso: string): string {
  if (Number.isNaN(Date.parse(sinceIso)) || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(sinceIso)) {
    throw new Error('GetMyMessages needs a valid ISO start time.');
  }
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<GetMyMessagesRequest xmlns="urn:ebay:apis:eBLBaseComponents">` +
    `<DetailLevel>ReturnHeaders</DetailLevel>` +
    `<FolderID>${INBOX_FOLDER_ID}</FolderID>` +
    `<StartTime>${sinceIso}</StartTime>` +
    `</GetMyMessagesRequest>`
  );
}

/**
 * Parse a GetMyMessages response into headers. Throws EbayTradingError on an eBay failure.
 * Messages sent by eBay itself (its own notices) are left out: they aren't buyers writing.
 */
export function parseGetMyMessages(xml: string): EbayMessageHeader[] {
  const root = parseTradingResponse(xml);
  const headers: EbayMessageHeader[] = [];
  for (const m of childrenOf(root, 'Messages', 'Message')) {
    const messageId = textOf(m, 'MessageID');
    if (!messageId) continue;
    if (textOf(m, 'Sender')?.trim().toLowerCase() === 'ebay') continue; // compared here, never returned
    headers.push({
      messageId,
      itemId: textOf(m, 'ItemID') ?? null,
      receivedAt: textOf(m, 'ReceiveDate') ?? null,
      read: textOf(m, 'Read')?.toLowerCase() === 'true',
    });
  }
  return headers;
}

export interface FetchMessagesOptions extends TradingCallOptions {
  /** ISO time: only messages received since then. */
  since: string;
}

/** Fetch message headers received since a time. Retries once on a 429 or 5xx from eBay. */
export async function fetchMessageHeaders(opts: FetchMessagesOptions): Promise<EbayMessageHeader[]> {
  const text = await postTradingCall('GetMyMessages', buildGetMyMessagesRequest(opts.since), opts);
  return parseGetMyMessages(text);
}
