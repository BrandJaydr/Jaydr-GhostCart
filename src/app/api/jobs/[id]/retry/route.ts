import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';

/**
 * POST /api/jobs/[id]/retry
 * Manually retry a failed job
 *
 * Resets job status to pending and attempt counter.
 *
 * @agent:oracle Add tests for manual retry
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const jobId = params.id;

  // Validate UUID format
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(jobId)) {
    return apiError('Invalid job ID format', null, 400);
  }

  // @agent:forge Replace this with the tenantId resolved from the
  // authenticated session once next-auth is configured.
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);

  try {
    await withTenant(tenantId, async (client) => {
      // Check if job exists and belongs to tenant
      const checkResult = await client.query(
        'SELECT id, status, killed FROM jobs WHERE id = $1 LIMIT 1',
        [jobId],
      );

      if ((checkResult.rowCount ?? 0) === 0) {
        throw new Error('Job not found');
      }

      const job = checkResult.rows[0];

      if (job.killed) {
        throw new Error('Cannot retry a killed job');
      }

      // Reset job for retry
      await client.query(
        `UPDATE jobs
         SET status = 'pending',
             attempts = 0,
             last_error = NULL,
             next_retry_at = now(),
             error_category = NULL
         WHERE id = $1`,
        [jobId],
      );

      // Log manual retry
      await client.query(
        `INSERT INTO audit_events
           (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
         VALUES ($1, NULL, 'job.retried', 'jobs', $2, $3, now())`,
        [tenantId, jobId, JSON.stringify({ manual: true })],
      );

      return { success: true };
    });

    return apiSuccess({
      jobId,
      message: 'Job queued for retry',
    });
  } catch (err) {
    console.error('[api/jobs/[id]/retry] Error:', err);

    if ((err as Error).message === 'Job not found') {
      return apiError('Job not found', null, 404);
    }

    if ((err as Error).message === 'Cannot retry a killed job') {
      return apiError('Cannot retry a killed job', null, 400);
    }

    return apiError('Failed to retry job', null, 500);
  }
}
