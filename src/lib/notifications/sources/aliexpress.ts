/**
 * Notices about a supplier changing something that matters to a live eBay
 * listing: the cost moved a lot, or the item ran out. They are only posted for
 * products that have an eBay draft, because a seller with no eBay listing has
 * nothing to fix. Everything here swallows its own errors: a notice that fails
 * to post must never break the product refresh that produced it.
 */

import { withTenant } from '@/lib/db/index';
import { createNotice } from '../create';

/** A move of at least this many percent is worth a notice. */
export const PRICE_MOVE_PERCENT = 5;
/** Keeps a notice readable in the panel; the product name is cut, never the percentage. */
const TITLE_MAX = 80;

export interface SupplierChange {
  title: string;
  oldCents: number | null;
  newCents: number | null;
  oldStock: number | null;
  inStock: boolean;
}

export interface SupplierChangeNotice {
  /** Price and stock notices group separately so each body stays true when it repeats. */
  kind: 'price' | 'stock';
  title: string;
  body: string;
  severity: 'info' | 'important';
}

const isMoney = (n: number | null): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** `prefix + name`, with the name cut (and an ellipsis added) so the whole fits. */
function fit(prefix: string, name: string): string {
  const room = TITLE_MAX - prefix.length;
  const clean = name.replace(/\s+/g, ' ').trim();
  return prefix + (clean.length > room ? `${clean.slice(0, Math.max(1, room - 1))}…` : clean);
}

/** What, if anything, to tell the seller about this refresh. Running out of stock outranks a price move. */
export function priceChangeNotice(i: SupplierChange): SupplierChangeNotice | null {
  if (!i.inStock && i.oldStock !== null && i.oldStock > 0) {
    return {
      kind: 'stock',
      title: fit('Out of stock at supplier: ', i.title),
      body: "Your eBay listing may sell something you can't supply. Check it before an order arrives.",
      severity: 'important',
    };
  }

  if (isMoney(i.oldCents) && isMoney(i.newCents) && i.newCents !== i.oldCents) {
    const diff = Math.abs(i.newCents - i.oldCents);
    // Integer arithmetic, so exactly 5% counts as 5% and 4.9% does not.
    if (diff * 100 >= i.oldCents * PRICE_MOVE_PERCENT) {
      const percent = Math.round((diff * 100) / i.oldCents);
      const up = i.newCents > i.oldCents;
      return {
        kind: 'price',
        title: fit(`Supplier price ${up ? 'up' : 'down'} ${percent}%: `, i.title),
        body: up
          ? 'Your eBay listing may no longer leave the margin you planned. Check its price.'
          : 'You may be able to lower your eBay price, or keep a bigger margin.',
        severity: up ? 'important' : 'info',
      };
    }
  }
  return null;
}

async function hasEbayDraft(tenantId: string, productId: string): Promise<boolean> {
  return withTenant(tenantId, async (client) => {
    const r = await client.query(
      `SELECT 1 FROM listing_drafts WHERE product_id = $1 AND marketplace = 'ebay' LIMIT 1`,
      [productId],
    );
    return (r.rowCount ?? 0) > 0;
  });
}

/** After a good supplier refresh: post the notice, if there is one and the seller has an eBay draft of it. */
export async function postSupplierChangeNotice(tenantId: string, productId: string, i: SupplierChange): Promise<void> {
  try {
    const notice = priceChangeNotice(i);
    if (!notice) return; // nothing worth saying, so no database work either
    if (!(await hasEbayDraft(tenantId, productId))) return;
    await createNotice({
      tenantId,
      type: 'price',
      severity: notice.severity,
      source: 'aliexpress',
      title: notice.title,
      body: notice.body,
      link: `/products/${productId}/review`,
      groupKey: `${notice.kind}:${productId}`,
    });
  } catch (err) {
    console.error('[notifications] supplier change notice failed:', (err as Error).message);
  }
}
