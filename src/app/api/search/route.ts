import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { likePattern } from '@/lib/search/like';

const LIMIT = 6;

/**
 * GET /api/search?q=…
 * Global search for the command palette: products and listing drafts in the
 * caller's workspace whose title (or SKU / source link for products) matches.
 */
export async function GET(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  const q = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q.length < 2) return apiSuccess({ products: [], listings: [] });

  const pattern = likePattern(q);
  try {
    const { products, listings } = await withTenant(tenantId, async (client) => {
      const products = await client.query(
        `SELECT id, title, primary_image_url, review_status, supplier_price_cents, currency
         FROM products
         WHERE tenant_id = $1
           AND (title ILIKE $2 ESCAPE '\\'
                OR source_url ILIKE $2 ESCAPE '\\'
                OR identifiers::text ILIKE $2 ESCAPE '\\')
         ORDER BY imported_at DESC
         LIMIT ${LIMIT}`,
        [tenantId, pattern],
      );
      const listings = await client.query(
        `SELECT id, title, state, marketplace, list_price_cents, currency
         FROM listing_drafts
         WHERE tenant_id = $1 AND title ILIKE $2 ESCAPE '\\'
         ORDER BY updated_at DESC
         LIMIT ${LIMIT}`,
        [tenantId, pattern],
      );
      return { products: products.rows, listings: listings.rows };
    });

    return apiSuccess({
      products: products.map((p) => ({
        id: p.id,
        title: p.title,
        imageUrl: p.primary_image_url,
        reviewStatus: p.review_status,
        priceCents: p.supplier_price_cents,
        currency: p.currency,
      })),
      listings: listings.map((l) => ({
        id: l.id,
        title: l.title,
        state: l.state,
        marketplace: l.marketplace,
        priceCents: l.list_price_cents,
        currency: l.currency,
      })),
    });
  } catch (err) {
    console.error('[api/search] error:', err);
    return apiError('Search failed', null, 500);
  }
}
