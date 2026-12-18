import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getDashboardSummary } from '@/lib/dashboard/summary';

/**
 * GET /api/dashboard/metrics
 * Dashboard summary for the signed-in workspace (live, tenant-scoped).
 */
export async function GET(_req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  try {
    return apiSuccess(await getDashboardSummary(tenantId));
  } catch (err) {
    console.error('[api/dashboard/metrics] error:', (err as Error).message);
    return apiError('Failed to fetch dashboard metrics', null, 500);
  }
}
