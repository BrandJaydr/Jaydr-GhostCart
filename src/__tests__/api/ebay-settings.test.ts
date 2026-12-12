/**
 * #164 finding 12 follow-up: the per-tenant eBay offer settings must have
 * a supported write path. PUT /api/ebay/settings updates the tenant's
 * latest active eBay connection; GET reads it back. Session-bound only.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockTenantQuery = vi.fn();
const mockWithTenant = vi.fn().mockImplementation(async (_tenantId: string, fn: (c: { query: typeof mockTenantQuery }) => unknown) =>
  fn({ query: mockTenantQuery }),
);
const mockBareQuery = vi.fn();

vi.mock('@/lib/db/index', () => ({
  withTenant: mockWithTenant,
  db: { query: mockBareQuery },
  DEV_TENANT_ID: '00000000-0000-0000-0000-000000000001',
}));

vi.mock('@/lib/auth/config', () => ({ authOptions: {} }));

const mockGetServerSession = vi.fn();
vi.mock('next-auth/next', () => ({ getServerSession: mockGetServerSession }));

const { GET, PUT } = await import('@/app/api/ebay/settings/route');

const TENANT_ID = '00000000-0000-0000-0000-000000000001';
const USER_ID = 'dev-user-1';

function putRequest(body: unknown): Request {
  return new Request('http://localhost:3000/api/ebay/settings', {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

function findQuery(fragment: string) {
  const call = mockTenantQuery.mock.calls.find(([sql]) => String(sql).includes(fragment));
  expect(call, `expected a tenant query containing ${fragment}`).toBeDefined();
  const [sql, params] = call as [string, unknown[]];
  return { sql, params };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockWithTenant.mockImplementation(async (_tenantId: string, fn: (c: { query: typeof mockTenantQuery }) => unknown) =>
    fn({ query: mockTenantQuery }),
  );
  mockGetServerSession.mockResolvedValue({
    user: { id: USER_ID, tenantId: TENANT_ID },
  });
  mockTenantQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('UPDATE marketplace_connections')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM marketplace_connections')) {
      return {
        rows: [
          {
            marketplace_id: 'EBAY_GB',
            fulfillment_policy_id: 'ful-uk',
            payment_policy_id: null,
            return_policy_id: null,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 1 };
  });
});

describe('PUT /api/ebay/settings', () => {
  it('updates the tenant connection inside withTenant and audits changed fields', async () => {
    const res = await PUT(putRequest({ marketplaceId: 'EBAY_GB', fulfillmentPolicyId: 'ful-uk' }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.marketplaceId).toBe('EBAY_GB');

    expect(mockWithTenant).toHaveBeenCalledTimes(1);
    expect(mockWithTenant.mock.calls[0][0]).toBe(TENANT_ID);
    expect(mockBareQuery).not.toHaveBeenCalled();

    const update = findQuery('UPDATE marketplace_connections');
    // params: tenant, mktPresent, mktValue, fulPresent, fulValue, payPresent, payValue, retPresent, retValue
    expect(update.params).toEqual([TENANT_ID, true, 'EBAY_GB', true, 'ful-uk', false, null, false, null]);

    const audit = findQuery('INSERT INTO audit_events');
    expect(audit.sql).toContain('ebay.offer_settings_updated');
    expect(JSON.parse(audit.params[1] as string)).toEqual({
      fields: ['marketplaceId', 'fulfillmentPolicyId'],
    });
  });

  it('clears a field when null is sent, leaving omitted fields unchanged', async () => {
    const res = await PUT(putRequest({ fulfillmentPolicyId: null }));

    expect(res.status).toBe(200);
    const update = findQuery('UPDATE marketplace_connections');
    expect(update.params).toEqual([TENANT_ID, false, null, true, null, false, null, false, null]);
  });

  it('returns 404 and writes no audit row when the tenant has no eBay connection', async () => {
    mockTenantQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE marketplace_connections')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await PUT(putRequest({ marketplaceId: 'EBAY_DE' }));

    expect(res.status).toBe(404);
    expect(mockTenantQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO audit_events'))).toBe(false);
  });

  it('rejects anonymous callers before any DB work', async () => {
    mockGetServerSession.mockResolvedValue(null);

    const res = await PUT(putRequest({ marketplaceId: 'EBAY_GB' }));

    expect(res.status).toBe(401);
    expect(mockWithTenant).not.toHaveBeenCalled();
  });

  it('rejects a session without a usable tenant', async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: USER_ID, tenantId: 'tenant_dev_001' } });

    const res = await PUT(putRequest({ marketplaceId: 'EBAY_GB' }));

    expect(res.status).toBe(401);
    expect(mockWithTenant).not.toHaveBeenCalled();
  });

  it.each([
    { marketplaceId: 'GB' },
    { marketplaceId: 'ebay_gb' },
    { fulfillmentPolicyId: 'has spaces' },
    { fulfillmentPolicyId: '' },
    { unknownField: 'x' },
  ])('returns 400 for invalid body %j', async (body: unknown) => {
    const res = await PUT(putRequest(body));

    expect(res.status).toBe(400);
    expect(mockWithTenant).not.toHaveBeenCalled();
  });

  it('returns 400 when no setting fields are provided', async () => {
    const res = await PUT(putRequest({}));

    expect(res.status).toBe(400);
    expect(mockWithTenant).not.toHaveBeenCalled();
  });
});

describe('GET /api/ebay/settings', () => {
  it('returns the tenant settings from withTenant scope', async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({
      marketplaceId: 'EBAY_GB',
      fulfillmentPolicyId: 'ful-uk',
      paymentPolicyId: null,
      returnPolicyId: null,
    });
    expect(mockWithTenant.mock.calls[0][0]).toBe(TENANT_ID);
    expect(mockBareQuery).not.toHaveBeenCalled();
  });

  it('returns 404 when no connection exists', async () => {
    mockTenantQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    const res = await GET();

    expect(res.status).toBe(404);
  });

  it('rejects anonymous callers', async () => {
    mockGetServerSession.mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(401);
    expect(mockWithTenant).not.toHaveBeenCalled();
  });
});
