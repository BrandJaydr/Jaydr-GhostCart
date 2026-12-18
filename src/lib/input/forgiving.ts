/**
 * Forgiving input parsing (UI plan Phase B1/B2).
 *
 * People paste whatever their phone or supplier gives them: share text with a
 * link buried in it, links without `https://`, prices like "US $12.40" or
 * "12,40 €". These helpers turn that into one clean value, or `null` when
 * there's genuinely nothing usable, so the UI can show a specific message.
 */

const URL_WITH_SCHEME = /https?:\/\/[^\s<>"'`]+/i;
// A bare host such as "a.aliexpress.com/_abc" or "www.example.com/item/1.html".
const BARE_HOST = /(?:^|[\s(<"'])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s<>"'`]*)?)/i;
// Punctuation that sticks to a link at the end of a sentence or inside brackets.
const TRAILING_JUNK = /[)\]}>.,;:!?'"’”»。、]+$/;

/**
 * Pull a single http(s) link out of whatever was typed or pasted.
 *
 * - "a.aliexpress.com/_mKeMeJp" → "https://a.aliexpress.com/_mKeMeJp"
 * - "Look at this! https://a.aliexpress.com/_mKeMeJp" → "https://a.aliexpress.com/_mKeMeJp"
 * - "https://example.com/item/1.html." → "https://example.com/item/1.html"
 *
 * Returns null when there's no link, or the link isn't http/https.
 */
export function normalizeProductUrl(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim();
  if (!text) return null;

  let candidate = text.match(URL_WITH_SCHEME)?.[0];
  if (!candidate) {
    // Refuse other schemes outright rather than guessing ("javascript:", "ftp://").
    // ("Look: a.aliexpress.com/…" is prose with a colon, not a scheme.)
    if (/^[a-z][a-z0-9+.-]*:\S/i.test(text) && !/^[a-z0-9.-]+:\d+/i.test(text)) return null;
    const bare = text.match(BARE_HOST)?.[1];
    if (!bare) return null;
    candidate = `https://${bare}`;
  }
  candidate = candidate.replace(TRAILING_JUNK, '');
  // "http//" or "https:/" typos leave the scheme unusable; URL() catches the rest.
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname.includes('.')) return null;
  } catch {
    return null;
  }
  return candidate;
}

/**
 * Parse a money amount typed by a person into whole cents.
 *
 * Accepts currency symbols and codes ("$12.40", "US $12.40", "12.40 USD"),
 * comma decimals ("12,40"), thousands separators ("1,234.50", "1.234,50",
 * "1 234,50") and whole numbers ("12"). Rounds to the nearest cent.
 *
 * Returns null for empty input, negatives, or anything that isn't one number.
 */
export function parseMoney(raw: string | null | undefined): number | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  // Any minus sign means a negative amount or a range ("10-15"): neither is a price.
  if (/[-−–]/.test(text)) return null;

  // Spaces that group thousands ("1 234,50") belong to the number.
  const joined = text.replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, '$1');
  // More than one number ("12 15", "$12.40 / $15") is not one amount.
  if ((joined.match(/\d[\d.,]*/g) ?? []).length !== 1) return null;

  // Keep digits and separators only; letters, symbols and spaces are decoration.
  const cleaned = joined.replace(/[^\d.,]/g, '');

  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let normalized: string;
  if (lastDot !== -1 && lastComma !== -1) {
    // Both present: whichever comes last is the decimal point.
    const decimal = lastDot > lastComma ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    normalized = cleaned.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma !== -1) {
    const parts = cleaned.split(',');
    // One comma followed by 1–2 digits is a decimal comma ("12,4", "12,40");
    // otherwise commas group thousands ("1,234", "1,234,567").
    normalized = parts.length === 2 && parts[1].length <= 2 ? `${parts[0]}.${parts[1]}` : parts.join('');
  } else if (lastDot !== -1) {
    const parts = cleaned.split('.');
    // Several dots can only be thousands grouping ("1.234.567").
    normalized = parts.length > 2 ? parts.join('') : cleaned;
  } else {
    normalized = cleaned;
  }

  if (!/^\d*\.?\d*$/.test(normalized) || normalized === '.') return null;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

/** Cents → the plain value shown back in an input after it loses focus ("12.40"). */
export function formatMoneyInput(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '' : (cents / 100).toFixed(2);
}
