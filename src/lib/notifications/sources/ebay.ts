/**
 * Notices that come from eBay syncs. Every function here swallows its own
 * errors: a notice that fails to post must never break the sync that
 * produced it.
 */

import type { AttentionItem, AttentionRule } from '@/lib/ebay/attention';
import { createNotice, type NoticeInput } from '../create';

async function post(input: NoticeInput): Promise<void> {
  try {
    await createNotice(input);
  } catch (err) {
    console.error('[notifications] eBay notice failed:', (err as Error).message);
  }
}

const ordersTitle = (n: number) => (n === 1 ? 'New eBay order' : `${n} new eBay orders`);

/**
 * "3 new eBay orders". The first sync reads 90 days of history, so it posts
 * nothing: only orders that appear after that count as news.
 */
export async function postOrderNotices(
  tenantId: string,
  s: { newOrders: number; firstRun: boolean },
): Promise<void> {
  if (s.firstRun || s.newOrders <= 0) return;
  await post({
    tenantId,
    type: 'order',
    source: 'ebay',
    title: ordersTitle(s.newOrders),
    body: 'See your sales and profit.',
    link: '/selling?status=sales',
    groupKey: 'ebay-orders',
    count: s.newOrders,
    groupTitle: ordersTitle,
  });
}

/**
 * Where a seller reads and answers buyers. Not confirmed against the live site
 * (verify by hand): if eBay moves it, only this constant changes.
 */
export const EBAY_INBOX_URL = 'https://mesg.ebay.com/mesgweb/ViewMessages/0';

const messagesTitle = (n: number) => (n === 1 ? 'New eBay buyer message' : `${n} new eBay buyer messages`);

/**
 * "2 new eBay buyer messages". Says that buyers wrote, never what they wrote or who they
 * are. The first sync reads the whole recent inbox, so it posts nothing.
 */
export async function postMessageNotices(
  tenantId: string,
  s: { newMessages: number; firstRun: boolean },
): Promise<void> {
  if (s.firstRun || s.newMessages <= 0) return;
  await post({
    tenantId,
    type: 'message',
    source: 'ebay',
    title: messagesTitle(s.newMessages),
    body: 'Open your eBay inbox to read and reply.',
    link: EBAY_INBOX_URL,
    groupKey: 'ebay-messages',
    count: s.newMessages,
    groupTitle: messagesTitle,
  });
}

/** eBay rejected the saved connection: the seller has to sign in to eBay again. */
export async function postReconnectNotice(tenantId: string, message: string): Promise<void> {
  await post({
    tenantId,
    type: 'sync',
    severity: 'important',
    source: 'ebay',
    title: 'Reconnect eBay',
    body: message,
    link: '/selling',
    groupKey: 'ebay-reconnect',
  });
}

/** eBay was unreachable or refused the read. Grouped, so repeats don't pile up. */
export async function postSyncFailureNotice(tenantId: string, message: string): Promise<void> {
  await post({
    tenantId,
    type: 'sync',
    severity: 'important',
    source: 'ebay',
    title: 'eBay sync failed',
    body: message,
    link: '/selling',
    groupKey: 'ebay-sync-failed',
  });
}

const listingsAre = (n: number) => (n === 1 ? '1 listing is' : `${n} listings are`);
const short = (title: string) => (title.length > 60 ? `${title.slice(0, 59)}…` : title);

const ATTENTION: Record<AttentionRule, { groupKey: string; title: (n: number) => string; body: (top: AttentionItem) => string }> = {
  watched: {
    groupKey: 'ebay-attention-watched',
    title: (n) => `${listingsAre(n)} watched but not selling`,
    body: (top) => `Most watched: ${short(top.title)} (${top.n} watchers).`,
  },
  selling_fast: {
    groupKey: 'ebay-attention-selling-fast',
    title: (n) => `${listingsAre(n)} selling fast, check supplier stock`,
    body: (top) => `Fastest: ${short(top.title)} (${top.n} sold in 24 hours).`,
  },
};

/** One notice for all the listings that newly meet a rule. `items` is sorted, highest first. */
export async function postAttentionNotice(tenantId: string, rule: AttentionRule, items: AttentionItem[]): Promise<void> {
  if (items.length === 0) return;
  const { groupKey, title, body } = ATTENTION[rule];
  await post({
    tenantId,
    type: 'attention',
    severity: 'info',
    source: 'ebay',
    title: title(items.length),
    body: body(items[0]),
    link: '/selling',
    groupKey,
    count: items.length,
    groupTitle: title,
  });
}
