import type { ListingDraft } from '@/lib/types/canonical';
import { LISTING_FIELD_COLUMNS, fieldsFromRow, itemSpecificsOf } from './fields';

/** Every listing_drafts column the API returns, in one place for all routes. */
export const LISTING_COLUMNS = [
  'id', 'tenant_id', 'product_id', 'marketplace', 'state', 'title', 'description',
  'list_price_cents', 'currency', 'attributes', 'shipping', 'image_urls',
  'idempotency_key', 'marketplace_listing_id', 'last_error', 'created_at', 'updated_at',
  ...Object.values(LISTING_FIELD_COLUMNS),
].join(', ');

/** Map a listing_drafts row to the API shape. */
export function rowToListing(row: Record<string, unknown>): ListingDraft {
  const attributes = (row.attributes as Record<string, unknown> | null) ?? {};
  return {
    id: row.id as string,
    tenantId: row.tenant_id as string,
    productId: row.product_id as string,
    marketplace: row.marketplace as string,
    state: row.state as ListingDraft['state'],
    title: row.title as string,
    description: row.description as string,
    attributes,
    listPriceCents: row.list_price_cents as number,
    currency: row.currency as string,
    shipping: (row.shipping as Record<string, unknown> | null) ?? {},
    imageUrls: (row.image_urls as string[] | null) ?? [],
    idempotencyKey: (row.idempotency_key as string | null) ?? null,
    marketplaceListingId: (row.marketplace_listing_id as string | null) ?? null,
    lastError: (row.last_error as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    fields: fieldsFromRow(row),
    itemSpecifics: itemSpecificsOf(attributes),
  };
}
