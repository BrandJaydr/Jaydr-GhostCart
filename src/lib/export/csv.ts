/**
 * CSV helpers for listing exports.
 *
 * Every cell is quoted and inner quotes doubled (RFC 4180). Cells that start
 * with = + - @ (or tab/CR) are prefixed with an apostrophe so spreadsheet
 * apps don't evaluate supplier-provided text as a formula (CSV injection).
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export interface ExportableListing {
  title: string | null;
  description: string | null;
  list_price_cents: number | null;
  currency: string | null;
  image_urls: string[] | null;
  marketplace: string | null;
  state: string | null;
}

/** eBay File Exchange-style columns for a listing draft export. */
export function listingsToCsv(listings: ExportableListing[]): string {
  return toCsv(
    ['*Title', 'Description', '*StartPrice', 'Currency', 'PicURL', 'Marketplace', 'State'],
    listings.map((l) => [
      l.title ?? '',
      l.description ?? '',
      l.list_price_cents === null || l.list_price_cents === undefined
        ? ''
        : (l.list_price_cents / 100).toFixed(2),
      l.currency ?? 'USD',
      (l.image_urls ?? []).join('|'),
      l.marketplace ?? '',
      l.state ?? '',
    ]),
  );
}
