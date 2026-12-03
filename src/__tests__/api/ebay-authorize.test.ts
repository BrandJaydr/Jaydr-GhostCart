import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

// These tests mock withTenant/db.query, so they cannot observe RLS behaviour or
// a bad column list. A real-DB integration test is still needed. They do assert
// that every write goes through withTenant (#130): a bare pool query fails RLS
// WITH CHECK and silently drops the connection.
const mockTenantQuery = vi.fn();
let inTenantTransaction = false;
const mockWithTenant = vi.fn().mockImplementation(async (_tenantId, fn) => {
  inTenantTransaction = true;
  try {
    return await fn({ query: mockTenantQuery });
  } finally {
    inTenantTransaction = false;
  }
});
const mockBareQuery = vi.fn();
vi.mock('@/lib/db/index.js', () => ({
  withTenant: mockWithTenant,
  db: { query: mockBareQuery },
  DEV_TENANT_ID: '00000000-0000-0000-0000-000000000001',
}));

const mockExchangeCodeForToken = vi.fn();
vi.mock('@/lib/adapters/ebay/ebay-client', () => ({
  eBayClient: vi.fn().mockImplementation(() => ({
    getAuthorizationUrl: (state: string) =>
      `https://oauth.ebay.com/oauth2/authorize?client_id=test&state=${state}`,
    exchangeCodeForToken: mockExchangeCodeForToken,
  })),
}));

const { GET: getAuthorize, POST: postAuthorize } = await import(
  '@/app/api/ebay/authorize/route'
);
const { decrypt, encrypt } = await import('@/lib/crypto/encryption');

// Test-only key material — not a real credential. 32 bytes expressed as hex.
const TEST_KEY = 'a'.repeat(64);

type QueryCall = [string, unknown[]];

function tenantCalls(): QueryCall[] {
  return mockTenantQuery.mock.calls as QueryCall[];
}

function findTenantQuery(sqlFragment: string): { sql: string; params: unknown[] } {
  const call = tenantCalls().find(([sql]) => sql.includes(sqlFragment));
  expect(call, `expected a tenant query containing ${sqlFragment}`).toBeDefined();
  return { sql: call![0], params: call![1] };
}

function validState(): string {
  return Buffer.from(`00000000-0000-0000-0000-000000000001:${Date.now()}`).toString('base64');
}

describe('eBay OAuth authorize routes', () => {
  const originalEnv = process.env;
  const devTenantId = '00000000-0000-0000-0000-000000000001';
  let exchangeCalledInTransaction: boolean | undefined;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    inTenantTransaction = false;
    exchangeCalledInTransaction = undefined;
    mockTenantQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
    mockBareQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
    mockExchangeCodeForToken.mockImplementation(async () => {
      exchangeCalledInTransaction = inTenantTransaction;
      return {
        accessToken: 'test-access-token',
        refreshToken: 'test-refresh-token',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      };
    });
    process.env = {
      ...originalEnv,
      EBAY_APP_ID: 'test-app-id',
      EBAY_CERT_ID: 'test-cert-id',
      EBAY_DEV_ID: 'test-dev-id',
      EBAY_RU_NAME: 'test-ru-name',
      ENCRYPTION_KEY: TEST_KEY,
    };
    delete process.env.TOKEN_ENCRYPTION_KEY;
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    // Only restore the console spy: restoreAllMocks() would also wipe the
    // implementations of the module mocks created above.
    consoleErrorSpy.mockRestore();
    process.env = originalEnv;
  });

  describe('POST /api/ebay/authorize', () => {
    it('returns authorization URL and stores state in audit_events inside withTenant', async () => {
      const req = new NextRequest('http://localhost:3000/api/ebay/authorize', {
        method: 'POST',
        body: JSON.stringify({ environment: 'sandbox' }),
      });

      const res = await postAuthorize(req);
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.data.authorizationUrl).toContain('oauth.ebay.com/oauth2/authorize');
      expect(body.data.state).toMatch(/^[A-Za-z0-9+/]+=*$/);
      expect(body.data.expiresIn).toBe(600);

      // The state must be recorded at initiation time — the callback compares
      // against this row, so a missing write would make every callback 401.
      expect(mockWithTenant).toHaveBeenCalledTimes(1);
      expect(mockWithTenant.mock.calls[0][0]).toBe(devTenantId);
      expect(mockBareQuery).not.toHaveBeenCalled();
      expect(tenantCalls()).toHaveLength(1);

      const [sql, params] = tenantCalls()[0];
      expect(sql).toContain('INSERT INTO audit_events');
      expect(sql).toContain("'ebay.auth_initiated'");
      expect(params[0]).toBe(devTenantId);
      expect(JSON.parse(params[1] as string)).toMatchObject({
        state: body.data.state,
        environment: 'sandbox',
      });
    });

    it('returns 400 when EBAY_APP_ID is missing', async () => {
      process.env.EBAY_APP_ID = '';
      const req = new NextRequest('http://localhost:3000/api/ebay/authorize', {
        method: 'POST',
        body: JSON.stringify({}),
      });

      const res = await postAuthorize(req);
      expect(res.status).toBe(400);
    });

    it('returns 400 when EBAY_DEV_ID or EBAY_RU_NAME is missing', async () => {
      for (const name of ['EBAY_DEV_ID', 'EBAY_RU_NAME'] as const) {
        process.env[name] = '';
        const req = new NextRequest('http://localhost:3000/api/ebay/authorize', {
          method: 'POST',
          body: JSON.stringify({}),
        });

        const res = await postAuthorize(req);
        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error).toContain(name);

        process.env[name] = `test-${name.toLowerCase()}`;
      }
    });

    it('returns 400 when request body is invalid JSON', async () => {
      const req = new NextRequest('http://localhost:3000/api/ebay/authorize', {
        method: 'POST',
        body: 'not-json',
      });

      const res = await postAuthorize(req);
      expect(res.status).toBe(400);
    });
  });

  describe('GET /api/ebay/authorize (callback)', () => {
    const validCode = 'test-auth-code';

    function callbackUrl(state = validState()): NextRequest {
      return new NextRequest(
        `http://localhost:3000/api/ebay/authorize?code=${validCode}&state=${encodeURIComponent(state)}`,
      );
    }

    function freshState(): void {
      mockTenantQuery.mockImplementation(async () => ({
        rows: [{ issued_at: new Date().toISOString() }],
        rowCount: 1,
      }));
    }

    it('exchanges code for token, persists it and logs success in tenant scope', async () => {
      freshState();

      const res = await getAuthorize(callbackUrl());
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.data.message).toBe('Token exchange successful');
      expect(body.data.hasRefreshToken).toBe(true);

      // State SELECT, connection UPSERT and success audit INSERT all run
      // through withTenant; the bare pool is never used for an audit write.
      expect(mockWithTenant).toHaveBeenCalledTimes(2);
      expect(mockWithTenant.mock.calls[0][0]).toBe(devTenantId);
      expect(mockWithTenant.mock.calls[1][0]).toBe(devTenantId);
      expect(mockBareQuery).not.toHaveBeenCalled();
      expect(tenantCalls()).toHaveLength(3);
      expect(tenantCalls()[0][0]).toContain('FROM audit_events');
      expect(tenantCalls()[1][0]).toContain('INSERT INTO marketplace_connections');
      expect(tenantCalls()[2][0]).toContain("'ebay.authorized'");
    });

    it('verifies state through withTenant and exchanges outside the transaction', async () => {
      freshState();

      const res = await getAuthorize(callbackUrl());
      expect(res.status).toBe(200);

      // The state SELECT must carry the tenant GUC via withTenant, not use the
      // bare pool (which made every legitimate callback 401 in pass 1).
      expect(mockWithTenant).toHaveBeenCalledTimes(2);
      expect((mockWithTenant.mock.calls[0] as [string])[0]).toBe(devTenantId);

      // The outbound eBay HTTP call must not hold a pooled client open.
      expect(exchangeCalledInTransaction).toBe(false);
    });

    it('upserts on the real UNIQUE(tenant_id, marketplace) constraint in tenant scope', async () => {
      freshState();

      const res = await getAuthorize(callbackUrl());
      expect(res.status).toBe(200);
      expect(mockWithTenant).toHaveBeenCalledWith(devTenantId, expect.any(Function));

      const { sql } = findTenantQuery('INSERT INTO marketplace_connections');
      expect(sql).toContain('ON CONFLICT (tenant_id, marketplace) DO UPDATE');
      expect(sql).not.toContain('ON CONFLICT (tenant_id, marketplace, environment)');
    });

    it('stores access and refresh tokens only as decryptable ciphertext', async () => {
      freshState();

      const res = await getAuthorize(callbackUrl());
      expect(res.status).toBe(200);

      // params: tenant, marketplace, app_id, cert_id, dev_id, ru_name,
      //         access_token, refresh_token, expires_at, environment
      const { params } = findTenantQuery('INSERT INTO marketplace_connections');
      const storedAccess = params[6] as string;
      const storedRefresh = params[7] as string;

      expect(storedAccess).not.toBe('test-access-token');
      expect(storedRefresh).not.toBe('test-refresh-token');
      expect(storedAccess.startsWith('v1:')).toBe(true);
      expect(storedRefresh.startsWith('v1:')).toBe(true);
      expect(decrypt(storedAccess)).toBe('test-access-token');
      expect(decrypt(storedRefresh)).toBe('test-refresh-token');
    });

    it('uses a fresh IV so identical tokens never produce identical ciphertext', async () => {
      freshState();

      await getAuthorize(callbackUrl());
      await getAuthorize(callbackUrl());

      const inserts = tenantCalls().filter(([sql]) =>
        sql.includes('INSERT INTO marketplace_connections'),
      );
      expect(inserts).toHaveLength(2);

      const first = inserts[0][1];
      const second = inserts[1][1];
      expect(first[6]).not.toBe(second[6]);
      expect(decrypt(first[6] as string)).toBe(decrypt(second[6] as string));
    });

    it('fails fast before exchange when no encryption key is configured', async () => {
      freshState();
      delete process.env.ENCRYPTION_KEY;
      delete process.env.TOKEN_ENCRYPTION_KEY;

      const res = await getAuthorize(callbackUrl());
      expect(res.status).toBe(500);
      expect(mockExchangeCodeForToken).not.toHaveBeenCalled();
      expect(tenantCalls().some(([sql]) => sql.includes('INSERT INTO marketplace_connections'))).toBe(
        false,
      );
      // State verification still ran in its own tenant transaction.
      expect(mockWithTenant).toHaveBeenCalledTimes(1);
    });

    it('accepts the legacy TOKEN_ENCRYPTION_KEY alias', async () => {
      freshState();
      delete process.env.ENCRYPTION_KEY;
      process.env.TOKEN_ENCRYPTION_KEY = TEST_KEY;

      const res = await getAuthorize(callbackUrl());
      expect(res.status).toBe(200);

      const { params } = findTenantQuery('INSERT INTO marketplace_connections');
      expect(decrypt(params[6] as string)).toBe('test-access-token');
    });

    it('rejects a tampered ciphertext envelope', () => {
      const parts = encrypt('secret').split(':');
      parts[2] = Buffer.alloc(16).toString('base64'); // corrupt auth tag
      expect(() => decrypt(parts.join(':'))).toThrow();
    });

    it('returns 400 when a required eBay env var is missing', async () => {
      process.env.EBAY_RU_NAME = '';
      const res = await getAuthorize(callbackUrl());
      expect(res.status).toBe(400);
      expect(mockExchangeCodeForToken).not.toHaveBeenCalled();
    });

    it('returns 401 when state is forged (not found in audit_events)', async () => {
      const forgedState = Buffer.from(`${devTenantId}:12345`).toString('base64');
      mockTenantQuery.mockResolvedValueOnce({ rows: [] });

      const res = await getAuthorize(callbackUrl(forgedState));
      expect(res.status).toBe(401);

      const body = await res.json();
      expect(body.error).toContain('Invalid or expired state');
      expect(mockExchangeCodeForToken).not.toHaveBeenCalled();
    });

    it('returns 401 when state is expired (older than 10 minutes)', async () => {
      const oldTimestamp = Date.now() - 11 * 60 * 1000; // 11 minutes ago
      const expiredState = Buffer.from(`${devTenantId}:${oldTimestamp}`).toString('base64');

      mockTenantQuery.mockResolvedValueOnce({
        rows: [{ issued_at: new Date(oldTimestamp).toISOString() }],
      });

      const res = await getAuthorize(callbackUrl(expiredState));
      expect(res.status).toBe(401);

      const body = await res.json();
      expect(body.error).toContain('Invalid or expired state');
      expect(mockExchangeCodeForToken).not.toHaveBeenCalled();
    });

    it('returns 400 when state parameter is missing', async () => {
      const req = new NextRequest(`http://localhost:3000/api/ebay/authorize?code=${validCode}`);
      const res = await getAuthorize(req);
      expect(res.status).toBe(400);
    });

    it('returns 400 when code parameter is missing', async () => {
      const req = new NextRequest(
        `http://localhost:3000/api/ebay/authorize?state=${encodeURIComponent(validState())}`,
      );
      const res = await getAuthorize(req);
      expect(res.status).toBe(400);
    });

    it('returns 400 when eBay returns an OAuth error', async () => {
      const req = new NextRequest(
        'http://localhost:3000/api/ebay/authorize?error=access_denied&error_description=User+denied+access',
      );

      const res = await getAuthorize(req);
      expect(res.status).toBe(400);

      const body = await res.json();
      expect(body.error).toContain('OAuth error');
      expect(body.details?.error_description).toBe('User denied access');
    });
  });
});
