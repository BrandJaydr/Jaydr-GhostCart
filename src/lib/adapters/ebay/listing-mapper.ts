/**
 * eBay Listing Mapper
 *
 * Maps CanonicalProduct and ListingDraft to eBay Trading API format.
 * Handles eBay-specific field transformations and validation.
 *
 * @agent:oracle Add tests for mapping edge cases
 */

import type { CanonicalProduct, ListingDraft } from '@/lib/types/canonical';
import type { ListingItem } from './ebay-client';

export interface MappingOptions {
  category?: string;
  condition?: string;
  listingType?: 'FixedPriceItem' | 'Chinese' | 'StoresFixedPrice';
  duration?: string;
  includeBrand?: boolean;
}

/**
 * Convert integer cents to a price with exactly 2 decimal places
 * (#165, finding 13). Plain `/ 100` yields floats like
 * 10.070000000000001 for 1007 cents; eBay expects 2-dp prices.
 */
export function centsToPrice(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

/**
 * Map CanonicalProduct to eBay ListingItem
 */
export function mapProductToEBayListing(
  product: CanonicalProduct,
  options: MappingOptions = {},
): ListingItem {
  const {
    category = 'Other',
    condition = 'New',
    listingType = 'FixedPriceItem',
    duration = 'GTC', // Good 'Til Cancelled
  } = options;

  // Truncate title to eBay's 80 character limit
  const title = truncateTitle(product.title, 80);

  // Sanitize and format description for eBay
  const description = formatDescription(product.description);

  // Extract image URLs
  const pictureURLs = [product.primaryImageUrl, ...product.additionalImageUrls].filter((url): url is string => Boolean(url));

  return {
    title,
    description,
    category,
    condition,
    startPrice: centsToPrice(product.supplierPriceCents), // Convert cents to dollars
    currency: product.currency,
    quantity: 1, // Default to 1 for single item
    pictureURLs,
    duration,
    listingType,
  };
}

/**
 * Partial type for listing data needed for eBay mapping
 */
export interface PartialListingData {
  title?: string;
  description?: string;
  listPriceCents?: number;
  currency?: string;
  imageUrls?: string[];
}

/**
 * Map ListingDraft to eBay ListingItem
 */
export function mapListingDraftToEBayListing(
  draft: ListingDraft | PartialListingData,
  options: MappingOptions = {},
): ListingItem {
  const {
    category = 'Other',
    condition = 'New',
    listingType = 'FixedPriceItem',
    duration = 'GTC',
  } = options;

  const title = truncateTitle(draft.title || '', 80);
  const description = formatDescription(draft.description || '');
  const pictureURLs = draft.imageUrls || [];

  return {
    title,
    description,
    category,
    condition,
    startPrice: centsToPrice(draft.listPriceCents || 0),
    currency: draft.currency || 'USD',
    quantity: 1,
    pictureURLs,
    duration,
    listingType,
  };
}

/**
 * Truncate title to eBay's 80 character limit
 * Preserves important keywords at the end
 */
function truncateTitle(title: string, maxLength: number): string {
  if (title.length <= maxLength) {
    return title;
  }

  // Try to truncate at word boundary
  const truncated = title.substring(0, maxLength - 3);
  const lastSpace = truncated.lastIndexOf(' ');

  if (lastSpace > maxLength * 0.7) {
    return truncated.substring(0, lastSpace) + '...';
  }

  return truncated + '...';
}

/**
 * Strip HTML tags with a quote-aware scanner (#163, finding 7).
 * The old regex /<[^>]*>/ broke on a `>` inside a quoted attribute
 * value (e.g. title="a > b") and leaked attribute text into the
 * description. This scanner skips comments wholesale and only ends
 * a tag at a `>` that is outside any single/double quotes.
 */
function stripHtmlToText(html: string): string {
  let out = '';
  let i = 0;

  while (i < html.length) {
    if (html[i] !== '<') {
      out += html[i];
      i += 1;
      continue;
    }

    if (html.startsWith('<!--', i)) {
      const commentEnd = html.indexOf('-->', i + 4);
      i = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }

    const next = html[i + 1];
    if (next && /[A-Za-z/!?]/.test(next)) {
      let quote: string | null = null;
      let j = i + 1;
      while (j < html.length) {
        const c = html[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '>') {
          break;
        }
        j += 1;
      }
      i = j < html.length ? j + 1 : html.length;
      continue;
    }

    // A '<' that does not start a tag is literal text.
    out += html[i];
    i += 1;
  }

  return out;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Decode the entities eBay descriptions commonly carry, before escaping. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[A-Za-z]+);/g, (match, body: string) => {
    if (body.startsWith('#')) {
      const codePoint =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return NAMED_ENTITIES[body] ?? match;
  });
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Format description for eBay HTML requirements (#163, finding 7)
 * - Strip existing HTML with a quote-aware scanner (no regex), then
 *   decode entities and escape the remaining plain text, so the only
 *   markup in the output is the formatter's own <p>, <ul> and <li>.
 * - Each run of "- " lines gets its own <ul>; intervening text is
 *   preserved between runs.
 * - Ensure mobile-friendly
 */
export function formatDescription(description: string): string {
  const plainText = decodeEntities(stripHtmlToText(description));

  const blocks: string[] = [];

  for (const paragraph of plainText.split(/\n\s*\n/)) {
    const lines = paragraph.split('\n');
    let textLines: string[] = [];
    let bulletItems: string[] = [];

    const flushText = () => {
      const text = textLines.map((line) => line.trim()).filter(Boolean).join('\n');
      if (text) {
        blocks.push(`<p>${escapeHtmlText(text)}</p>`);
      }
      textLines = [];
    };

    const flushBullets = () => {
      if (bulletItems.length > 0) {
        const items = bulletItems
          .map((item) => `<li>${escapeHtmlText(item)}</li>`)
          .join('');
        blocks.push(`<ul>${items}</ul>`);
        bulletItems = [];
      }
    };

    for (const line of lines) {
      const bullet = line.match(/^\s*-\s+(.*)$/);
      if (bullet) {
        flushText();
        bulletItems.push(bullet[1].trim());
      } else {
        flushBullets();
        textLines.push(line);
      }
    }
    flushText();
    flushBullets();
  }

  return blocks.join('');
}

/**
 * Validate eBay listing requirements
 */
export function validateEBayListing(item: ListingItem): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!item.title || item.title.length < 5) {
    errors.push('Title must be at least 5 characters');
  }

  if (item.title.length > 80) {
    errors.push('Title must not exceed 80 characters');
  }

  if (!item.description || item.description.length < 10) {
    errors.push('Description must be at least 10 characters');
  }

  if (!item.category) {
    errors.push('Category is required');
  }

  if (!item.condition) {
    errors.push('Condition is required');
  }

  if (item.startPrice <= 0) {
    errors.push('Price must be greater than 0');
  }

  if (!item.currency || item.currency.length !== 3) {
    errors.push('Currency must be a valid 3-letter code');
  }

  if (item.quantity <= 0) {
    errors.push('Quantity must be greater than 0');
  }

  if (!item.pictureURLs || item.pictureURLs.length === 0) {
    errors.push('At least one image is required');
  }

  if (item.pictureURLs.length > 12) {
    errors.push('Maximum 12 images allowed');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Get eBay condition ID from condition name
 */
export function getEBayConditionId(condition: string): string {
  const conditionMap: Record<string, string> = {
    'new': '1000',
    'new with tags': '1000',
    'new without tags': '1500',
    'new with defects': '1750',
    'like new': '2000',
    'open box': '2010',
    'certified refurbished': '2020',
    'excellent - refurbished': '2030',
    'very good': '3000',
    'good': '4000',
    'acceptable': '5000',
    'salvage': '7000',
    'for parts': '7000',
  };

  const normalized = condition.toLowerCase().trim();
  return conditionMap[normalized] || '1000'; // Default to New
}

/**
 * Get eBay category ID from category name
 * Note: This is a simplified mapping. In production, use eBay's Category API.
 */
export function getEBayCategoryId(category: string): string {
  const categoryMap: Record<string, string> = {
    'electronics': '293',
    'clothing': '15724',
    'home': '11700',
    'garden': '631',
    'toys': '220',
    'sports': '888',
    'automotive': '6000',
    'books': '267',
    'music': '11233',
    'collectibles': '1',
    'other': '20081',
  };

  const normalized = category.toLowerCase().trim();
  return categoryMap[normalized] || '20081'; // Default to Other
}
