import { beforeEach, describe, expect, it, vi } from 'vitest';

const sync = vi.fn();
vi.mock('@/lib/ebay/sync-listings', () => ({ syncEbayListings: (...a: unknown[]) => sync(...a) }));
vi.mock('@/lib/auth/tenant', () => ({ getAuthenticatedTenantId: vi.fn(async () => '00000000-0000-0000-0000-000000000001') }));

const { POST } = await import('@/app/api/ebay/sync/route');
const { EbaySyncError } = await import('@/lib/ebay/connection');

beforeEach(() => {
  sync.mockReset();
});

describe('POST /api/ebay/sync', () => {
  it('returns the summary', async () => {
    sync.mockResolvedValue({ active: 3, sold: 1, unsold: 0, ended: 0, linked: 1, partial: false, warnings: [] });
    const res = await POST();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ active: 3, linked: 1 });
    expect(sync).toHaveBeenCalledWith('00000000-0000-0000-0000-000000000001');
  });

  it('rejects signed-out callers without syncing', async () => {
    const auth = await import('@/lib/auth/tenant');
    vi.mocked(auth.getAuthenticatedTenantId).mockResolvedValueOnce(null);
    expect((await POST()).status).toBe(401);
    expect(sync).not.toHaveBeenCalled();
  });

  it.each([
    ['not_connected', 409],
    ['needs_reconnect', 409],
    ['ebay_error', 502],
  ] as const)('maps %s to HTTP %i with a code the page can act on', async (kind, status) => {
    sync.mockRejectedValue(new EbaySyncError('nope', kind));
    const res = await POST();
    expect(res.status).toBe(status);
    expect((await res.json()).details).toEqual({ code: kind });
  });

  it('hides unexpected errors behind a plain message', async () => {
    sync.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    const res = await POST();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('ECONNREFUSED');
  });
});
