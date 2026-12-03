import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';

/**
 * POST /api/jobs/kill
 * Kill all queued jobs for the authenticated tenant (emergency stop)
 *
 * @agent:oracle Add tests for kill switch
 */
export async function POST(_req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return apiError('Unauthorized', null, 401);
  }

  try {
    const killedCount = await withTenant(tenantId, async (client) => {
      const result = await client.query(
        'SELECT jobs.kill_all_tenant_jobs($1, NULL) as killed',
        [tenantId],
      );

      const killed = parseInt(result.rows[0].killed as string, 10);

      // Log kill switch activation
      await client.query(
        `INSERT INTO audit_events
           (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
         VALUES ($1, NULL, 'jobs.kill_switch', 'jobs', NULL, $2, now())`,
        [tenantId, JSON.stringify({ killedCount: killed })],
      );

      return killed;
    });

    return apiSuccess({
      message: `Killed ${killedCount} queued jobs`,
      killedCount,
    });
  } catch (err) {
    console.error('[api/jobs/kill] Error:', err);
    return apiError('Failed to kill jobs', null, 500);
  }
}
