import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { ListingListQuerySchema, ListingCreateSchema } from '@/lib/validation/schemas';
import type { ListingDraft } from '@/lib/types/canonical';
import { withTenant } from '@/lib/db';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { defaultsFromRow, prefillItemSpecifics } from '@/lib/listings/fields';
import { LISTING_COLUMNS, rowToListing } from '@/lib/listings/row';

/**
 * GET /api/listings
 * List listing drafts for the authenticated tenant.
 */
export async function GET(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  const url = new URL(req.url);
  const queryParams = Object.fromEntries(url.searchParams.entries());

  const parseResult = ListingListQuerySchema.safeParse(queryParams);
  if (!parseResult.success) {
    return apiError('Invalid query parameters', parseResult.error.flatten().fieldErrors, 400);
  }

  const { page, limit, state } = parseResult.data;
  const offset = (page - 1) * limit;

  try {
    const result = await withTenant<{ rows: ListingDraft[]; count: string }>(
      tenantId,
      async (client) => {
        const whereClause = state
          ? 'WHERE tenant_id = $1 AND state = $2'
          : 'WHERE tenant_id = $1';
        const countQuery = `SELECT COUNT(*) FROM listing_drafts ${whereClause}`;
        const countResult = await client.query(countQuery, state ? [tenantId, state] : [tenantId]);

        const dataQuery = `
          SELECT ${LISTING_COLUMNS}
            FROM listing_drafts
           ${whereClause}
           ORDER BY updated_at DESC
           LIMIT $${state ? 3 : 2} OFFSET $${state ? 4 : 3}
        `;
        const params = state
          ? [tenantId, state, limit, offset]
          : [tenantId, limit, offset];
        const dataResult = await client.query(dataQuery, params);
        const rows = dataResult.rows.map(rowToListing);

        return { rows, count: countResult.rows[0].count };
      },
    );

    return apiSuccess(result.rows, { page, limit, total: parseInt(result.count, 10) });
  } catch (err) {
    console.error('[API] GET /api/listings DB error:', (err as Error).message);
    return apiError('Failed to fetch listings', undefined, 500);
  }
}


/**
 * POST /api/listings
 * Create a new listing draft from a reviewed product.
 */
export async function POST(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }

  const parseResult = ListingCreateSchema.safeParse(body);
  if (!parseResult.success) {
    return apiError('Validation failed', parseResult.error.flatten().fieldErrors, 400);
  }

  const { productId, marketplace, idempotencyKey } = parseResult.data;

  try {
    const draft = await withTenant<ListingDraft>(
      tenantId,
      async (client) => {
        const product = await client.query(
          `SELECT id, title, description, supplier_price_cents, currency,
                  primary_image_url, additional_image_urls, review_status, identifiers
             FROM products WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
          [productId, tenantId],
        );
        if (product.rowCount === 0) {
          throw Object.assign(new Error('Product not found'), { status: 404 });
        }
        const p = product.rows[0];
        if (p.review_status !== 'approved') {
          throw Object.assign(new Error('Approve the product before creating a listing'), { status: 409 });
        }

        // One open draft per product and marketplace: return it instead of
        // creating a duplicate (GC-L6-02).
        const existing = await client.query(
          `SELECT ${LISTING_COLUMNS} FROM listing_drafts
            WHERE tenant_id = $1 AND product_id = $2 AND marketplace = $3
              AND state IN ('draft', 'ready_for_review')
            ORDER BY updated_at DESC LIMIT 1`,
          [tenantId, productId, marketplace],
        );
        if ((existing.rowCount ?? 0) > 0) return rowToListing(existing.rows[0]);

        // Prefill from the reviewed product: eBay caps titles at 80 characters;
        // the starting price is a 60% markup ending in .99 for the merchant to adjust.
        const supplierCents = Number(p.supplier_price_cents ?? 0);
        const suggestedCents = supplierCents > 0
          ? Math.max(99, Math.ceil((supplierCents * 1.6) / 100) * 100 - 1)
          : null;
        const images = [p.primary_image_url, ...(p.additional_image_urls ?? [])].filter(
          (u: unknown): u is string => typeof u === 'string' && u.length > 0,
        );

        // eBay fields: the workspace's listing defaults, the first variant's SKU
        // (or a short product id), and item specifics from the supplier data.
        const defaultsRow = await client.query(
          'SELECT * FROM tenant_listing_defaults WHERE tenant_id = $1 LIMIT 1',
          [tenantId],
        );
        const d = defaultsFromRow(defaultsRow.rows[0]);
        const variants = await client.query(
          `SELECT sku, options FROM product_variants
            WHERE tenant_id = $1 AND product_id = $2 ORDER BY position, sku`,
          [tenantId, productId],
        );
        const variantRows = (variants.rows ?? []) as { sku: string; options: Record<string, unknown> | null }[];
        const sku = variantRows.length === 1 ? variantRows[0].sku : `GC-${String(productId).slice(0, 8)}`;
        const itemSpecifics = prefillItemSpecifics(
          p.identifiers as Record<string, unknown> | null,
          variantRows.map((v) => v.options ?? {}),
        );

        const inserted = await client.query(
          `INSERT INTO listing_drafts
             (tenant_id, product_id, marketplace, state, title, description,
              list_price_cents, currency, attributes, shipping, image_urls,
              idempotency_key, sku, category_id, condition_id, quantity,
              best_offer_enabled, shipping_policy, return_policy, payment_policy,
              handling_days, location_postcode, location_country, created_at, updated_at)
           VALUES ($1, $2, $3, 'draft', $4, $5, $6, $7, $8::jsonb,
                   '{}'::jsonb, $9::text[], $10, $11, $12, $13, $14,
                   $15, $16, $17, $18, $19, $20, $21, now(), now())
           ON CONFLICT (idempotency_key) DO UPDATE
             SET updated_at = EXCLUDED.updated_at
           RETURNING ${LISTING_COLUMNS}`,
          [
            tenantId,
            productId,
            marketplace,
            String(p.title ?? '').slice(0, 80),
            p.description ?? '',
            suggestedCents,
            p.currency ?? 'USD',
            JSON.stringify({ itemSpecifics }),
            images,
            idempotencyKey ?? null,
            sku,
            d.categoryId,
            d.conditionId,
            d.quantity,
            d.bestOfferEnabled,
            d.shippingPolicy,
            d.returnPolicy,
            d.paymentPolicy,
            d.handlingDays,
            d.locationPostcode,
            d.locationCountry,
          ],
        );
        return rowToListing(inserted.rows[0]);
      },
    );

    return apiSuccess(draft, undefined, 201);
  } catch (err) {
    const status = (err as { status?: number }).status;
    console.error('[API] POST /api/listings DB error:', (err as Error).message);
    if (status === 404) return apiError('Product not found', null, 404);
    if (status === 409) return apiError((err as Error).message, null, 409);
    return apiError('Failed to create listing draft', undefined, 500);
  }
}
