import { getServerSession } from 'next-auth/next';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/api/response';
import { authOptions } from '@/lib/auth/config';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { withTenant } from '@/lib/db/index';

/**
 * Per-tenant eBay offer settings (#164, finding 12 follow-up).
 *
 * Migration 0017 added per-tenant marketplace/policy columns to
 * marketplace_connections and the listing worker reads them, but nothing
 * wrote them. This route is the supported write/read path:
 *
 * - PUT updates the tenant's latest active eBay connection. Only fields
 *   present in the body change; an explicit null clears a field back to
 *   the eBay client defaults (EBAY_US / 'default' policies).
 * - GET returns the current settings for that connection.
 *
 * Both require a signed-in session with a UUID tenant; the tenant is
 * always taken from the session, never the request body.
 */

const marketplaceIdSchema = z
  .string()
  .trim()
  .regex(/^EBAY_[A-Z_]+$/, 'marketplaceId must look like an eBay marketplace ID (e.g. EBAY_GB)');

const policyIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'policy IDs may only contain letters, digits, _ and -');

const OfferSettingsSchema = z
  .object({
    marketplaceId: marketplaceIdSchema.nullable().optional(),
    fulfillmentPolicyId: policyIdSchema.nullable().optional(),
    paymentPolicyId: policyIdSchema.nullable().optional(),
    returnPolicyId: policyIdSchema.nullable().optional(),
  })
  .strict();

interface SessionUser {
  id?: unknown;
}

async function getSettingsContext(): Promise<{ userId: string; tenantId: string } | null> {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return null;
  }

  const session = await getServerSession(authOptions);
  const user = session?.user as SessionUser | null | undefined;
  const userId = typeof user?.id === 'string' ? user.id : null;
  if (!userId) {
    return null;
  }

  return { userId, tenantId };
}

const SETTINGS_SELECT = `SELECT marketplace_id, fulfillment_policy_id, payment_policy_id, return_policy_id
   FROM marketplace_connections
   WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
   ORDER BY connected_at DESC
   LIMIT 1`;

function toSettings(row: Record<string, unknown> | undefined) {
  return {
    marketplaceId: (row?.marketplace_id as string | null) ?? null,
    fulfillmentPolicyId: (row?.fulfillment_policy_id as string | null) ?? null,
    paymentPolicyId: (row?.payment_policy_id as string | null) ?? null,
    returnPolicyId: (row?.return_policy_id as string | null) ?? null,
  };
}

/**
 * GET /api/ebay/settings
 * Return the current per-tenant eBay offer settings.
 */
export async function GET() {
  const context = await getSettingsContext();
  if (!context) {
    return apiError('Authentication required', null, 401);
  }

  try {
    const settings = await withTenant(context.tenantId, async (client) => {
      const res = await client.query(SETTINGS_SELECT, [context.tenantId]);
      return res.rows.length > 0 ? toSettings(res.rows[0]) : null;
    });

    if (!settings) {
      return apiError('No active eBay connection for this tenant. Connect eBay first.', null, 404);
    }

    return apiSuccess(settings);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return apiError(`Failed to load eBay offer settings: ${message}`, null, 500);
  }
}

/**
 * PUT /api/ebay/settings
 * Update the tenant's eBay marketplace/policy IDs. Fields omitted from
 * the body stay unchanged; explicit nulls clear back to client defaults.
 */
export async function PUT(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }

  const parsed = OfferSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('Validation failed', parsed.error.flatten().fieldErrors, 400);
  }

  const changed = (
    [
      'marketplaceId',
      'fulfillmentPolicyId',
      'paymentPolicyId',
      'returnPolicyId',
    ] as const
  ).filter((field) => field in parsed.data);

  if (changed.length === 0) {
    return apiError('At least one offer setting field is required', null, 400);
  }

  const context = await getSettingsContext();
  if (!context) {
    return apiError('Authentication required', null, 401);
  }

  const { tenantId } = context;
  const present = (field: string) => field in parsed.data;

  try {
    const settings = await withTenant(tenantId, async (client) => {
      const updated = await client.query(
        `UPDATE marketplace_connections
            SET marketplace_id        = CASE WHEN $2 THEN $3 ELSE marketplace_id END,
                fulfillment_policy_id = CASE WHEN $4 THEN $5 ELSE fulfillment_policy_id END,
                payment_policy_id     = CASE WHEN $6 THEN $7 ELSE payment_policy_id END,
                return_policy_id      = CASE WHEN $8 THEN $9 ELSE return_policy_id END
          WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
            AND id = (
              SELECT id FROM marketplace_connections
               WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
               ORDER BY connected_at DESC
               LIMIT 1
            )`,
        [
          tenantId,
          present('marketplaceId'),
          parsed.data.marketplaceId ?? null,
          present('fulfillmentPolicyId'),
          parsed.data.fulfillmentPolicyId ?? null,
          present('paymentPolicyId'),
          parsed.data.paymentPolicyId ?? null,
          present('returnPolicyId'),
          parsed.data.returnPolicyId ?? null,
        ],
      );

      if (updated.rowCount === 0) {
        return null;
      }

      await client.query(
        `INSERT INTO audit_events
           (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
         VALUES ($1, NULL, 'ebay.offer_settings_updated', 'marketplace_connections', NULL, $2, now())`,
        [tenantId, JSON.stringify({ fields: changed })],
      );

      const res = await client.query(SETTINGS_SELECT, [tenantId]);
      return toSettings(res.rows[0]);
    });

    if (!settings) {
      return apiError('No active eBay connection for this tenant. Connect eBay first.', null, 404);
    }

    return apiSuccess(settings);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return apiError(`Failed to update eBay offer settings: ${message}`, null, 500);
  }
}
