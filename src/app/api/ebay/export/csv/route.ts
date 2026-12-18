import type { NextRequest } from 'next/server';
import { apiError } from '@/lib/api/response';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { listingsToCsv, type ExportableListing } from '@/lib/export/csv';

/**
 * GET /api/ebay/export/csv[?id=<listing uuid>]
 * Export the signed-in workspace's listing drafts (or one draft) as CSV.
 */
export async function GET(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  const id = req.nextUrl.searchParams.get('id');
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (id && !uuidRegex.test(id)) return apiError('Invalid listing ID format', null, 400);

  try {
    const rows = await withTenant(tenantId, async (client) => {
      const result = await client.query(
        `SELECT title, description, list_price_cents, currency, image_urls, marketplace, state
           FROM listing_drafts
          WHERE tenant_id = $1 ${id ? 'AND id = $2' : ''}
          ORDER BY updated_at DESC`,
        id ? [tenantId, id] : [tenantId],
      );
      return result.rows as ExportableListing[];
    });

    if (id && rows.length === 0) return apiError('Listing not found', null, 404);

    const filename = id ? `ghostcart-listing-${id.slice(0, 8)}.csv` : 'ghostcart-listings.csv';
    return new Response(listingsToCsv(rows), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename=${filename}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('[api/ebay/export/csv] Error:', (err as Error).message);
    return apiError('Failed to export CSV', null, 500);
  }
}
