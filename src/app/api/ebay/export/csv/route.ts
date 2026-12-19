import type { NextRequest } from 'next/server';
import { apiError } from '@/lib/api/response';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { listingsToCsv, type ExportableListing } from '@/lib/export/csv';
import { listingsToEbayCsv } from '@/lib/listings/fields';
import { LISTING_COLUMNS, rowToListing } from '@/lib/listings/row';

/**
 * GET /api/ebay/export/csv[?id=<listing uuid>][&format=simple]
 * Export the signed-in workspace's listing drafts (or one draft) as CSV.
 * Default: eBay's bulk-upload template (Seller Hub Reports → Upload).
 * format=simple: the original 7-column file, for spreadsheets.
 */
export async function GET(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  const id = req.nextUrl.searchParams.get('id');
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (id && !uuidRegex.test(id)) return apiError('Invalid listing ID format', null, 400);

  const simple = req.nextUrl.searchParams.get('format') === 'simple';

  try {
    const rows = await withTenant(tenantId, async (client) => {
      const result = await client.query(
        `SELECT ${LISTING_COLUMNS}
           FROM listing_drafts
          WHERE tenant_id = $1 ${id ? 'AND id = $2' : ''}
          ORDER BY updated_at DESC`,
        id ? [tenantId, id] : [tenantId],
      );
      return result.rows as Record<string, unknown>[];
    });

    if (id && rows.length === 0) return apiError('Listing not found', null, 404);

    const csv = simple
      ? listingsToCsv(rows as unknown as ExportableListing[])
      : listingsToEbayCsv(rows.map((r) => {
          const l = rowToListing(r);
          return { ...l.fields!, ...l, itemSpecifics: l.itemSpecifics ?? [] };
        }));
    const base = id ? `ghostcart-listing-${id.slice(0, 8)}` : 'ghostcart-listings';
    const filename = `${base}${simple ? '-simple' : '-ebay'}.csv`;
    return new Response(csv, {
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
