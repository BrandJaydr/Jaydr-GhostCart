import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { ListingDefaultsSchema } from '@/lib/validation/schemas';
import { DEFAULTABLE_FIELDS, LISTING_FIELD_COLUMNS, defaultsFromRow } from '@/lib/listings/fields';

/**
 * GET /api/settings/listing-defaults
 * The workspace's eBay listing defaults (built-in values when none are saved).
 */
export async function GET() {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);
  try {
    const row = await withTenant(tenantId, async (client) => {
      const r = await client.query('SELECT * FROM tenant_listing_defaults WHERE tenant_id = $1 LIMIT 1', [tenantId]);
      return r.rows[0] as Record<string, unknown> | undefined;
    });
    return apiSuccess({ ...defaultsFromRow(row), saved: Boolean(row) });
  } catch (err) {
    console.error('[api/settings/listing-defaults] GET error:', (err as Error).message);
    return apiError('Failed to load listing defaults', null, 500);
  }
}

/**
 * PUT /api/settings/listing-defaults
 * Save the workspace's defaults. Applies to drafts created from now on;
 * existing drafts keep their values.
 */
export async function PUT(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }
  const parsed = ListingDefaultsSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('Validation failed', parsed.error.flatten().fieldErrors, 400);
  }

  // Full replace: every defaultable field is written (missing ones become null/false).
  const data = parsed.data as Record<string, unknown>;
  const columns = DEFAULTABLE_FIELDS.map((k) => LISTING_FIELD_COLUMNS[k]);
  const values = DEFAULTABLE_FIELDS.map((k) => (k === 'bestOfferEnabled' ? data[k] === true : data[k] ?? null));

  try {
    const row = await withTenant(tenantId, async (client) => {
      const r = await client.query(
        `INSERT INTO tenant_listing_defaults (tenant_id, ${columns.join(', ')}, updated_at)
         VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')}, now())
         ON CONFLICT (tenant_id) DO UPDATE SET
           ${columns.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, updated_at = now()
         RETURNING *`,
        [tenantId, ...values],
      );
      return r.rows[0] as Record<string, unknown>;
    });
    return apiSuccess({ ...defaultsFromRow(row), saved: true });
  } catch (err) {
    console.error('[api/settings/listing-defaults] PUT error:', (err as Error).message);
    return apiError('Failed to save listing defaults', null, 500);
  }
}
