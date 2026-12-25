import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { ListingUpdateSchema } from '@/lib/validation/schemas';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { LISTING_FIELD_COLUMNS } from '@/lib/listings/fields';
import { LISTING_COLUMNS, rowToListing } from '@/lib/listings/row';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** API field → column for every field PUT may change. */
const COLUMN_MAP: Record<string, string> = {
  title: 'title',
  description: 'description',
  listPriceCents: 'list_price_cents',
  currency: 'currency',
  attributes: 'attributes',
  shipping: 'shipping',
  imageUrls: 'image_urls',
  state: 'state',
  ...LISTING_FIELD_COLUMNS,
};

/**
 * GET /api/listings/[id]
 * Retrieve a single listing draft by ID with tenant isolation.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  const listingId = params.id;
  if (!UUID_RE.test(listingId)) {
    return apiError('Invalid listing ID format', null, 400);
  }

  try {
    const result = await withTenant(tenantId, (client) => client.query(
      `SELECT ${LISTING_COLUMNS} FROM listing_drafts WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
      [listingId, tenantId],
    ));

    if (result.rowCount === 0) {
      return apiError('Listing not found', null, 404);
    }
    return apiSuccess(rowToListing(result.rows[0]));
  } catch (err) {
    console.error('[api/listings/[id]] GET error:', err);
    return apiError('Failed to fetch listing', null, 500);
  }
}

/**
 * PUT /api/listings/[id]
 * Partial update of a listing draft, including the eBay fields. Item specifics
 * are stored in attributes.itemSpecifics without touching other attribute keys.
 * Emits an audit event for the update.
 */
export async function PUT(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  const listingId = params.id;
  if (!UUID_RE.test(listingId)) {
    return apiError('Invalid listing ID format', null, 400);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }

  const parseResult = ListingUpdateSchema.safeParse(body);
  if (!parseResult.success) {
    return apiError('Validation failed', parseResult.error.flatten().fieldErrors, 400);
  }

  const { itemSpecifics, ...updates } = parseResult.data;

  if (Object.keys(updates).length === 0 && itemSpecifics === undefined) {
    return apiError('No fields to update', null, 400);
  }

  try {
    const row = await withTenant(tenantId, async (client) => {
      const checkResult = await client.query(
        'SELECT id FROM listing_drafts WHERE id = $1 AND tenant_id = $2 LIMIT 1',
        [listingId, tenantId],
      );
      if (checkResult.rowCount === 0) {
        throw new Error('Listing not found');
      }

      const setClauses: string[] = [];
      const values: unknown[] = [listingId, tenantId];

      for (const [key, value] of Object.entries(updates)) {
        const column = COLUMN_MAP[key];
        if (column && value !== undefined) {
          values.push(value);
          setClauses.push(`${column} = $${values.length}`);
        }
      }

      if (itemSpecifics !== undefined) {
        values.push(JSON.stringify(itemSpecifics));
        // When `attributes` is also being replaced, write the specifics into the new value.
        const base = updates.attributes !== undefined ? `$${values.indexOf(updates.attributes) + 1}::jsonb` : 'attributes';
        const i = setClauses.findIndex((c) => c.startsWith('attributes ='));
        if (i >= 0) setClauses.splice(i, 1);
        setClauses.push(`attributes = jsonb_set(COALESCE(${base}, '{}'::jsonb), '{itemSpecifics}', $${values.length}::jsonb)`);
      }

      setClauses.push('updated_at = now()');

      const result = await client.query(
        `UPDATE listing_drafts SET ${setClauses.join(', ')}
          WHERE id = $1 AND tenant_id = $2
          RETURNING ${LISTING_COLUMNS}`,
        values,
      );
      if (result.rowCount === 0) {
        throw new Error('Failed to update listing');
      }

      await client.query(
        `INSERT INTO audit_events
          (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
         VALUES ($1, NULL, 'listing.updated', 'listings', $2, $3, now())`,
        [tenantId, listingId, JSON.stringify({ ...updates, ...(itemSpecifics ? { itemSpecifics } : {}) })],
      );

      return result.rows[0];
    });

    return apiSuccess(rowToListing(row));
  } catch (err) {
    if ((err as Error).message === 'Listing not found') {
      return apiError('Listing not found', null, 404);
    }
    console.error('[api/listings/[id]] PUT error:', err);
    return apiError('Failed to update listing', null, 500);
  }
}
