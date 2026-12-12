import { apiError, apiSuccess } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { withTenant } from '@/lib/db/index';
import {
  EBayConnectionNotFoundError,
  syncEBayPaidOrdersForTenant,
} from '@/lib/ebay/orders-sync';

/**
 * eBay paid orders (GC-206 slice 1, #180) — read-only.
 *
 * - GET  /api/ebay/orders        lists stored paid orders for the
 *                                signed-in tenant, newest first.
 * - POST /api/ebay/orders        "Sync now": fetches PAID orders from
 *                                the Fulfillment API and upserts them
 *                                idempotently, then returns counts.
 *
 * Tenant always comes from the session, never the request.
 */

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;

function parseLimit(raw: string | null): number {
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_LIMIT;
  }
  return Math.min(parsed, MAX_LIMIT);
}

interface OrderRow {
  ebay_order_id: string;
  fulfillment_status: string | null;
  payment_status: string | null;
  item_title: string | null;
  item_sku: string | null;
  ebay_listing_id: string | null;
  line_items: unknown;
  quantity: number;
  total_value: string | null;
  currency: string | null;
  placed_at: string | Date | null;
  paid_at: string | Date | null;
  ship_by_at: string | Date | null;
  last_seen_at: string | Date | null;
}

function toOrder(row: OrderRow) {
  const iso = (value: string | Date | null) =>
    value ? new Date(value).toISOString() : null;
  return {
    orderId: row.ebay_order_id,
    fulfillmentStatus: row.fulfillment_status,
    paymentStatus: row.payment_status,
    itemTitle: row.item_title,
    itemSku: row.item_sku,
    ebayListingId: row.ebay_listing_id,
    lineItems: Array.isArray(row.line_items) ? row.line_items : [],
    quantity: row.quantity,
    totalValue: row.total_value,
    currency: row.currency,
    placedAt: iso(row.placed_at),
    paidAt: iso(row.paid_at),
    shipByAt: iso(row.ship_by_at),
    lastSeenAt: iso(row.last_seen_at),
  };
}

export async function GET(req: Request) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return apiError('Authentication required', null, 401);
  }

  const limit = parseLimit(new URL(req.url).searchParams.get('limit'));

  try {
    const orders = await withTenant(tenantId, async (client) => {
      const res = await client.query(
        `SELECT ebay_order_id, fulfillment_status, payment_status,
                item_title, item_sku, ebay_listing_id, line_items, quantity,
                total_value, currency, placed_at, paid_at, ship_by_at, last_seen_at
           FROM ebay_orders
          WHERE tenant_id = $1
          ORDER BY placed_at DESC NULLS LAST, last_seen_at DESC
          LIMIT $2`,
        [tenantId, limit],
      );
      return (res.rows as OrderRow[]).map(toOrder);
    });

    return apiSuccess({ orders });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return apiError(`Failed to load eBay orders: ${message}`, null, 500);
  }
}

export async function POST() {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return apiError('Authentication required', null, 401);
  }

  try {
    const summary = await syncEBayPaidOrdersForTenant(tenantId);
    return apiSuccess(summary);
  } catch (error) {
    if (error instanceof EBayConnectionNotFoundError) {
      return apiError(error.message, null, 404);
    }
    const message = error instanceof Error ? error.message : 'Unknown error';
    return apiError(`eBay order sync failed: ${message}`, null, 502);
  }
}
