import type { PoolClient } from 'pg';
import { eBayClient, type OAuthToken } from '@/lib/adapters/ebay/ebay-client';
import {
  isPaidOrder,
  mapEBayOrderToRecord,
  type EBayPaidOrderRecord,
  type RawEBayOrder,
} from '@/lib/adapters/ebay/orders';
import { withTenant } from '@/lib/db/index';
import { decrypt, encrypt } from '@/lib/crypto/encryption';

/**
 * Paid-order sync (GC-206 slice 1, #180).
 *
 * Manual "Sync now" only: load the tenant's stored eBay connection,
 * fetch PAID orders from the Fulfillment API for the last 90 days,
 * and upsert them into `ebay_orders` keyed by (tenant_id, ebay_order_id)
 * — re-running the sync updates rows in place instead of duplicating.
 * No poller, no cron in this slice.
 */

export class EBayConnectionNotFoundError extends Error {
  constructor() {
    super('No active eBay connection for this tenant. Connect eBay first.');
    this.name = 'EBayConnectionNotFoundError';
  }
}

export interface PaidOrdersPage {
  orders: RawEBayOrder[];
  total: number;
}

export interface SyncSummary {
  fetched: number;
  upserted: number;
  skipped: number;
}

export interface SyncPaidOrdersDeps {
  fetchPage: (offset: number, limit: number) => Promise<PaidOrdersPage>;
  upsert: (record: EBayPaidOrderRecord, raw: RawEBayOrder) => Promise<void>;
  pageSize?: number;
}

/**
 * Page through every paid order and upsert each one. The Fulfillment
 * API query filters by creation date only (PAID is not a valid
 * fulfillment status), so returned orders are kept only when
 * `orderPaymentStatus === 'PAID'` — across all fulfillment states,
 * including already-fulfilled paid orders in the 90-day window.
 * Stops when a page comes back empty or the reported total is
 * reached, so a shrinking result set mid-sync cannot loop forever.
 */
export async function syncPaidOrders(deps: SyncPaidOrdersDeps): Promise<SyncSummary> {
  const pageSize = deps.pageSize ?? 100;
  let fetched = 0;
  let upserted = 0;
  let skipped = 0;
  let offset = 0;

  for (;;) {
    const page = await deps.fetchPage(offset, pageSize);
    if (page.orders.length === 0) {
      break;
    }

    for (const raw of page.orders) {
      fetched += 1;
      if (!isPaidOrder(raw)) {
        skipped += 1;
        continue;
      }
      const record = mapEBayOrderToRecord(raw);
      if (!record) {
        skipped += 1;
        continue;
      }
      await deps.upsert(record, raw);
      upserted += 1;
    }

    offset += page.orders.length;
    if (page.total > 0 && offset >= page.total) {
      break;
    }
    if (page.orders.length < pageSize) {
      break;
    }
  }

  return { fetched, upserted, skipped };
}

interface StoredConnection {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  environment: 'sandbox' | 'production';
}

async function loadConnection(client: PoolClient, tenantId: string): Promise<StoredConnection | null> {
  const res = await client.query(
    `SELECT access_token, refresh_token, token_expires_at, environment
       FROM marketplace_connections
      WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
      ORDER BY connected_at DESC
      LIMIT 1`,
    [tenantId],
  );
  const row = res.rows[0] as
    | {
        access_token?: string;
        refresh_token?: string;
        token_expires_at?: string | Date;
        environment?: string;
      }
    | undefined;
  if (!row?.access_token || !row?.refresh_token) {
    return null;
  }

  return {
    accessToken: decrypt(row.access_token),
    refreshToken: decrypt(row.refresh_token),
    expiresAt: row.token_expires_at ? new Date(row.token_expires_at) : new Date(0),
    environment: row.environment === 'production' ? 'production' : 'sandbox',
  };
}

const UPSERT_SQL = `INSERT INTO ebay_orders
     (tenant_id, marketplace, ebay_order_id, fulfillment_status, payment_status,
      item_title, item_sku, ebay_listing_id, line_items, quantity, total_value, currency,
      placed_at, paid_at, ship_by_at, raw, first_seen_at, last_seen_at, updated_at)
   VALUES ($1, 'ebay', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, now(), now(), now())
   ON CONFLICT (tenant_id, ebay_order_id) DO UPDATE
     SET fulfillment_status = EXCLUDED.fulfillment_status,
         payment_status     = EXCLUDED.payment_status,
         item_title         = EXCLUDED.item_title,
         item_sku           = EXCLUDED.item_sku,
         ebay_listing_id    = EXCLUDED.ebay_listing_id,
         line_items         = EXCLUDED.line_items,
         quantity           = EXCLUDED.quantity,
         total_value        = EXCLUDED.total_value,
         currency           = EXCLUDED.currency,
         placed_at          = EXCLUDED.placed_at,
         paid_at            = EXCLUDED.paid_at,
         ship_by_at         = EXCLUDED.ship_by_at,
         raw                = EXCLUDED.raw,
         last_seen_at       = now(),
         updated_at         = now()`;

/**
 * Sync one tenant's paid eBay orders. Throws
 * EBayConnectionNotFoundError when the tenant has no active eBay
 * connection; eBay HTTP failures propagate to the caller.
 */
export async function syncEBayPaidOrdersForTenant(tenantId: string): Promise<SyncSummary> {
  const connection = await withTenant(tenantId, (client) => loadConnection(client, tenantId));
  if (!connection) {
    throw new EBayConnectionNotFoundError();
  }

  const client = new eBayClient({
    appId: process.env.EBAY_APP_ID || '',
    certId: process.env.EBAY_CERT_ID || '',
    devId: process.env.EBAY_DEV_ID || '',
    ruName: process.env.EBAY_RU_NAME || '',
    environment: connection.environment,
  });
  const storedToken: OAuthToken = {
    accessToken: connection.accessToken,
    refreshToken: connection.refreshToken,
    expiresAt: connection.expiresAt,
    tokenType: 'Bearer',
  };
  client.setToken(storedToken);

  const to = new Date();
  const from = new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);

  const summary = await syncPaidOrders({
    fetchPage: (offset, limit) => client.getPaidOrders({ from, to, limit, offset }),
    upsert: async (record, raw) => {
      await withTenant(tenantId, async (dbClient) => {
        await dbClient.query(UPSERT_SQL, [
          tenantId,
          record.ebayOrderId,
          record.fulfillmentStatus,
          record.paymentStatus,
          record.itemTitle,
          record.itemSku,
          record.ebayListingId,
          JSON.stringify(record.lineItems),
          record.quantity,
          record.totalValue,
          record.currency,
          record.placedAt,
          record.paidAt,
          record.shipByAt,
          JSON.stringify(raw),
        ]);
      });
    },
  });

  // Persist tokens if getAccessToken refreshed them during the sync,
  // so the next manual sync starts from the fresh pair.
  const current = client.peekToken();
  if (current && current.accessToken !== connection.accessToken) {
    await withTenant(tenantId, async (dbClient) => {
      await dbClient.query(
        `UPDATE marketplace_connections
            SET access_token = $2, refresh_token = $3, token_expires_at = $4
          WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
            AND id = (
              SELECT id FROM marketplace_connections
               WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
               ORDER BY connected_at DESC
               LIMIT 1
            )`,
        [
          tenantId,
          encrypt(current.accessToken),
          encrypt(current.refreshToken),
          current.expiresAt,
        ],
      );
    });
  }

  return summary;
}
