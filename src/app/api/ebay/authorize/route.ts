import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { randomBytes } from 'node:crypto';
import { getServerSession } from 'next-auth/next';
import { apiSuccess, apiError } from '@/lib/api/response';
import { z } from 'zod';
import { type eBayConfig, eBayClient } from '@/lib/adapters/ebay/ebay-client';
import { authOptions } from '@/lib/auth/config';
import { withTenant } from '@/lib/db/index';
import { assertEncryptionConfigured, encrypt } from '@/lib/crypto/encryption';

/**
 * Schema for eBay authorization request
 */
const AuthorizeSchema = z.object({
  environment: z.enum(['sandbox', 'production']).optional(),
});

/**
 * Maximum age of an OAuth state before it is considered stale. States are
 * short-lived by design: a stale state is worthless to an attacker and
 * signals a replay attempt.
 */
const STATE_MAX_AGE_MINUTES = 10;
const STATE_MAX_AGE_SECONDS = STATE_MAX_AGE_MINUTES * 60;

const TENANT_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AuthorizeSessionUser {
  id?: unknown;
  tenantId?: unknown;
}

/**
 * Resolve the signed-in user and tenant for an authorization attempt.
 *
 * The OAuth state is bound to the session that started the flow, so an
 * anonymous caller cannot begin a connection and the callback can only redeem
 * a state created by the same user in the same tenant. Returns null when there
 * is no usable session, and callers reject with 401.
 */
async function getAuthorizeContext(): Promise<{
  userId: string;
  tenantId: string;
} | null> {
  const session = await getServerSession(authOptions);
  const user = session?.user as AuthorizeSessionUser | null | undefined;

  const userId = typeof user?.id === 'string' ? user.id : null;
  const tenantId = typeof user?.tenantId === 'string' ? user.tenantId : null;

  if (!userId || !tenantId || !TENANT_UUID_PATTERN.test(tenantId)) {
    return null;
  }

  return { userId, tenantId };
}

/**
 * All four eBay app credentials are required by the OAuth flow: `ruName` is
 * sent as `redirect_uri` by both getAuthorizationUrl() and
 * exchangeCodeForToken(), and devId is part of the app identity. Checking only
 * appId/certId let a misconfigured environment build a broken auth URL or fail
 * the exchange downstream instead of failing closed here.
 *
 * @returns the names of the missing variables (never their values).
 */
const REQUIRED_EBAY_ENV = ['EBAY_APP_ID', 'EBAY_CERT_ID', 'EBAY_DEV_ID', 'EBAY_RU_NAME'] as const;

function missingEbayEnv(): string[] {
  return REQUIRED_EBAY_ENV.filter((name) => !process.env[name]);
}

/**
 * Verify the OAuth state returned by eBay against the row stored at
 * authorize-initiation time, and return its environment.
 *
 * The callback previously only decoded the returned state and checked that
 * its tenant prefix matched the dev tenant UUID. A forged state carrying the
 * well-known dev UUID therefore passed. This looks the state up for the exact
 * session user and tenant and enforces freshness, failing closed on any
 * mismatch.
 *
 * @returns the stored environment, or null when the state is invalid/stale.
 */
async function lookupStoredState(
  client: PoolClient,
  tenantId: string,
  userId: string,
  state: string,
): Promise<'sandbox' | 'production' | null> {
  const { rows } = await client.query(
    `SELECT environment
       FROM ebay_oauth_states
      WHERE state = $1
        AND tenant_id = $2
        AND user_id = $3
        AND created_at > now() - make_interval(mins => $4)
      LIMIT 1`,
    [state, tenantId, userId, STATE_MAX_AGE_MINUTES],
  );

  const environment = rows[0]?.environment;
  return environment === 'sandbox' || environment === 'production' ? environment : null;
}

/**
 * POST /api/ebay/authorize
 * Initiate eBay OAuth 2.0 authorization flow
 *
 * Returns the authorization URL where the user can grant consent.
 *
 * @agent:oracle Add tests for OAuth flow
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }

  const parseResult = AuthorizeSchema.safeParse(body);
  if (!parseResult.success) {
    return apiError('Validation failed', parseResult.error.flatten().fieldErrors, 400);
  }

  const { environment = 'sandbox' } = parseResult.data;

  const context = await getAuthorizeContext();
  if (!context) {
    return apiError('Authentication required', null, 401);
  }
  const { userId, tenantId } = context;

  const missing = missingEbayEnv();
  if (missing.length > 0) {
    return apiError(
      `Missing required eBay environment variables: ${missing.join(', ')}`,
      null,
      400,
    );
  }

  try {
    // Load eBay config from environment variables
    const config: eBayConfig = {
      appId: process.env.EBAY_APP_ID || '',
      certId: process.env.EBAY_CERT_ID || '',
      devId: process.env.EBAY_DEV_ID || '',
      ruName: process.env.EBAY_RU_NAME || '',
      environment,
    };

    // Generate an unguessable state parameter for CSRF protection
    const state = randomBytes(32).toString('base64url');

    // Create eBay client and get authorization URL
    const oauthClient = new eBayClient(config);
    const authUrl = oauthClient.getAuthorizationUrl(state);

    // Store the state so the callback can verify and consume it. The row is
    // bound to the session user and tenant (see getAuthorizeContext).
    try {
      await withTenant(tenantId, async (client: PoolClient) => {
        await client.query(
          `INSERT INTO ebay_oauth_states (state, tenant_id, user_id, environment)
           VALUES ($1, $2, $3, $4)`,
          [state, tenantId, userId, environment],
        );

        await client.query(
          `INSERT INTO audit_events
             (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
            VALUES ($1, NULL, 'ebay.auth_initiated', 'marketplace_connections', NULL, $2, now())`,
          [tenantId, JSON.stringify({ environment })],
        );
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      return apiError(`Failed to initiate authorization: ${message}`, null, 500);
    }

    return apiSuccess({ authorizationUrl: authUrl, state, expiresIn: STATE_MAX_AGE_SECONDS });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return apiError(`Failed to initiate authorization: ${message}`, null, 500);
  }
}

/**
 * GET /api/ebay/authorize
 * Handle OAuth callback from eBay
 *
 * Verifies the stored state, exchanges the code for tokens, then persists the
 * encrypted tokens to marketplace_connections (#127/#130).
 */
export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams;
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const error = searchParams.get('error');

  if (error) {
    return apiError(
      `OAuth error: ${error}`,
      { error_description: searchParams.get('error_description') },
      400,
    );
  }

  if (!code) {
    return apiError('Authorization code is required', null, 400);
  }

  if (!state) {
    return apiError('State parameter is required', null, 400);
  }

  const context = await getAuthorizeContext();
  if (!context) {
    return apiError('Authentication required', null, 401);
  }
  const { userId, tenantId } = context;

  const missing = missingEbayEnv();
  if (missing.length > 0) {
    return apiError(
      `Missing required eBay environment variables: ${missing.join(', ')}`,
      null,
      400,
    );
  }

  try {
    // Look the state up in a short tenant-scoped transaction, then release the
    // pooled client before any network I/O. withTenant sets the
    // ghostcart.tenant_id GUC before the SELECT; a bare pool query would see
    // no rows and reject every legitimate callback.
    const storedEnvironment = await withTenant(tenantId, async (client: PoolClient) =>
      lookupStoredState(client, tenantId, userId, state),
    );

    if (!storedEnvironment) {
      // A forged, mismatched, or expired state is rejected before any token
      // exchange happens. This is returned, never thrown, so no catch-branch
      // string match is needed.
      return apiError('Invalid or expired state parameter', null, 401);
    }

    // Load eBay config from environment variables. The environment comes from
    // the stored state, which was recorded when this flow started, rather than
    // being hardcoded to sandbox.
    const config: eBayConfig = {
      appId: process.env.EBAY_APP_ID || '',
      certId: process.env.EBAY_CERT_ID || '',
      devId: process.env.EBAY_DEV_ID || '',
      ruName: process.env.EBAY_RU_NAME || '',
      environment: storedEnvironment,
    };

    // eBay returns the refresh token only once. Fail before the exchange if
    // the master key is missing, so a configuration error cannot discard it.
    assertEncryptionConfigured();

    // The exchange runs outside any transaction. Holding a pooled client
    // (max 10, connectionTimeoutMillis 5000) across this outbound HTTP call
    // would let a slow eBay token endpoint starve the whole pool.
    const oauthClient = new eBayClient(config);
    const tokenResponse = await oauthClient.exchangeCodeForToken(code);

    // GC-102: dynamic tenant tokens never hit the database in plaintext.
    // Encrypt with the operator-supplied master key; each token gets a fresh
    // IV (see src/lib/crypto/encryption.ts).
    const encryptedAccessToken = encrypt(tokenResponse.accessToken);
    const encryptedRefreshToken = encrypt(tokenResponse.refreshToken);

    // Persist the exchange so the connection survives a restart, and record
    // the success event in the same tenant-scoped transaction. The only
    // unique constraint is mkt_conn_tenant_marketplace_key = UNIQUE
    // (tenant_id, marketplace) from migration 0002 — the old target
    // (tenant_id, marketplace, environment) matched only the plain index
    // added by migration 0006, so every upsert failed after a successful
    // exchange (#127). withTenant sets the GUC required by migration 0003's
    // RLS WITH CHECK; no bare db.query is used for either write (#130).
    const consumed = await withTenant(tenantId, async (client: PoolClient) => {
      // Consume the state in the same transaction as the credential write.
      // rowCount 0 means another callback already consumed it: abort before
      // storing anything so a replayed callback cannot rebind the connection.
      const consumed = await client.query(
        `DELETE FROM ebay_oauth_states
          WHERE state = $1
            AND tenant_id = $2
            AND user_id = $3`,
        [state, tenantId, userId],
      );

      if (consumed.rowCount === 0) {
        return false;
      }

      await client.query(
        `INSERT INTO marketplace_connections
           (tenant_id, marketplace, app_id, cert_id, dev_id, ru_name,
            access_token, refresh_token, token_expires_at, environment, connected_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
         ON CONFLICT (tenant_id, marketplace) DO UPDATE
           SET app_id = EXCLUDED.app_id,
               cert_id = EXCLUDED.cert_id,
               dev_id = EXCLUDED.dev_id,
               ru_name = EXCLUDED.ru_name,
               access_token = EXCLUDED.access_token,
               refresh_token = EXCLUDED.refresh_token,
               token_expires_at = EXCLUDED.token_expires_at,
               environment = EXCLUDED.environment,
               connected_at = now()`,
        [
          tenantId,
          'ebay',
          config.appId,
          config.certId,
          config.devId,
          config.ruName,
          encryptedAccessToken,
          encryptedRefreshToken,
          tokenResponse.expiresAt,
          config.environment,
        ],
      );

      await client.query(
        `INSERT INTO audit_events
           (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
         VALUES ($1, NULL, 'ebay.authorized', 'marketplace_connections', NULL, $2, now())`,
        [tenantId, JSON.stringify({ environment: config.environment })],
      );

      return true;
    });

    if (!consumed) {
      return apiError('Invalid or expired state parameter', null, 401);
    }

    return apiSuccess({
      message: 'Token exchange successful',
      tokenExpiresAt: tokenResponse.expiresAt,
      hasRefreshToken: !!tokenResponse.refreshToken,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return apiError(`Failed to exchange code for token: ${message}`, null, 500);
  }
}
