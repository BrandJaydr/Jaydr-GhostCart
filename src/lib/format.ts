/** Display helpers shared by the dashboard, product and listing screens. */

export function formatMoney(cents: number | null | undefined, currency = 'USD'): string {
  if (cents === null || cents === undefined || Number.isNaN(cents)) return '—';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const seconds = Math.round((Date.now() - then) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

/** Markup of a list price over the supplier cost, as a percentage. */
export function markupPercent(listCents: number | null | undefined, costCents: number | null | undefined): number | null {
  if (!listCents || !costCents || costCents <= 0) return null;
  return Math.round(((listCents - costCents) / costCents) * 1000) / 10;
}

const MARKETPLACE_NAMES: Record<string, string> = { ebay: 'eBay', amazon: 'Amazon', etsy: 'Etsy', shopify: 'Shopify' };

/** Display name for a marketplace id ("ebay" → "eBay"). */
export function marketplaceName(id: string | null | undefined): string {
  if (!id) return '—';
  return MARKETPLACE_NAMES[id.toLowerCase()] ?? id.charAt(0).toUpperCase() + id.slice(1);
}
