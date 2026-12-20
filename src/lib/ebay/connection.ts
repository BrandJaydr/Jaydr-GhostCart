/**
 * Load a tenant's eBay connection and hand back a usable access token,
 * refreshing (and saving the new tokens, encrypted) when it is about to expire.
 *
 * Shared by every eBay read that runs on behalf of a seller: listings now,
 * orders and traffic later.
 */

import { eBayClient, type eBayConfig } from '@/lib/adapters/ebay/ebay-client';
import { withTenant } from '@/lib/db/index';
import { decrypt, encrypt } from '@/lib/crypto/encryption';

export type EbaySyncErrorKind = 'not_connected' | 'needs_reconnect' | 'ebay_error';

export class EbaySyncError extends Error {
  constructor(message: string, readonly kind: EbaySyncErrorKind) {
    super(message);
    this.name = 'EbaySyncError';
  }
}

export interface EbayAccess {
  accessToken: string;
  environment: 'sandbox' | 'production';
}

/** Refresh this long before the token actually expires. */
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export interface ConnectionDeps {
  /** Replaceable in tests. Defaults to a real eBayClient built from the connection row. */
  refreshToken?: (
    config: eBayConfig,
    refreshToken: string,
  ) => Promise<{ accessToken: string; refreshToken: string; expiresAt: Date }>;
  now?: () => Date;
}

const defaultRefresh: NonNullable<ConnectionDeps['refreshToken']> = (config, refreshToken) =>
  new eBayClient(config).refreshAccessToken(refreshToken);

/** Record that the seller must reconnect eBay (shown as a banner on the Selling page). */
export async function markNeedsReconnect(tenantId: string, message: string): Promise<void> {
  await withTenant(tenantId, (client) =>
    client.query(
      `UPDATE marketplace_connections
          SET needs_reconnect = true, last_sync_error = $2
        WHERE tenant_id = $1 AND marketplace = 'ebay'`,
      [tenantId, message.slice(0, 500)],
    ),
  );
}

export async function getEbayAccess(tenantId: string, deps: ConnectionDeps = {}): Promise<EbayAccess> {
  const { refreshToken = defaultRefresh, now = () => new Date() } = deps;

  const row = await withTenant(tenantId, async (client) => {
    const r = await client.query(
      `SELECT app_id, cert_id, dev_id, ru_name, access_token, refresh_token, token_expires_at, environment
         FROM marketplace_connections
        WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
        ORDER BY connected_at DESC
        LIMIT 1`,
      [tenantId],
    );
    return r.rows[0] as Record<string, unknown> | undefined;
  });

  if (!row || !row.access_token) {
    throw new EbaySyncError('No eBay account is connected.', 'not_connected');
  }

  const environment = row.environment === 'production' ? 'production' : 'sandbox';
  let accessToken: string;
  let refresh: string | null;
  try {
    accessToken = decrypt(String(row.access_token));
    refresh = row.refresh_token ? decrypt(String(row.refresh_token)) : null;
  } catch {
    // Unreadable tokens (key changed, bad data): the only fix is to connect again.
    await markNeedsReconnect(tenantId, 'Stored eBay credentials could not be read.');
    throw new EbaySyncError('Your eBay connection needs to be set up again.', 'needs_reconnect');
  }

  const expiresAt = row.token_expires_at ? new Date(String(row.token_expires_at)) : null;
  const expiring = !expiresAt || expiresAt.getTime() < now().getTime() + REFRESH_BUFFER_MS;
  if (!expiring) return { accessToken, environment };

  if (!refresh) {
    await markNeedsReconnect(tenantId, 'The eBay connection has expired.');
    throw new EbaySyncError('Your eBay connection has expired. Reconnect eBay to continue.', 'needs_reconnect');
  }

  const config: eBayConfig = {
    appId: String(row.app_id ?? process.env.EBAY_APP_ID ?? ''),
    certId: String(row.cert_id ?? process.env.EBAY_CERT_ID ?? ''),
    devId: String(row.dev_id ?? process.env.EBAY_DEV_ID ?? ''),
    ruName: String(row.ru_name ?? process.env.EBAY_RU_NAME ?? ''),
    environment,
  };

  let fresh;
  try {
    fresh = await refreshToken(config, refresh);
  } catch (err) {
    const message = (err as Error).message;
    // eBay answers a revoked or expired refresh token with invalid_grant.
    if (/invalid_grant|invalid_client|unauthorized_client/i.test(message)) {
      await markNeedsReconnect(tenantId, 'eBay no longer accepts the saved connection.');
      throw new EbaySyncError('eBay no longer accepts the saved connection. Reconnect eBay to continue.', 'needs_reconnect');
    }
    throw new EbaySyncError(`Couldn't refresh the eBay connection: ${message.slice(0, 200)}`, 'ebay_error');
  }

  await withTenant(tenantId, (client) =>
    client.query(
      `UPDATE marketplace_connections
          SET access_token = $2, refresh_token = $3, token_expires_at = $4
        WHERE tenant_id = $1 AND marketplace = 'ebay'`,
      [tenantId, encrypt(fresh.accessToken), encrypt(fresh.refreshToken), fresh.expiresAt],
    ),
  );
  return { accessToken: fresh.accessToken, environment };
}
