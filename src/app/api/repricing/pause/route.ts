import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { z } from 'zod';
import { setRepricingPause, isRepricingPaused } from '@/lib/repricing/engine';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getAuthenticatedUserId } from '@/lib/auth/session-user';

/**
 * Schema for pause request.
 * scope "global" pauses repricing for every tenant (the original behaviour);
 * scope "tenant" pauses only the caller's workspace.
 */
const PauseSchema = z.object({
  paused: z.boolean(),
  reason: z.string().max(500).optional(),
  scope: z.enum(['global', 'tenant']).default('global'),
});

/**
 * POST /api/repricing/pause
 * Set global or tenant-specific pause state. Restricted to ADMIN_EMAILS by
 * middleware; the acting user and tenant come from the session.
 */
export async function POST(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return apiError('Unauthorized', null, 401);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }

  const parseResult = PauseSchema.safeParse(body);
  if (!parseResult.success) {
    return apiError('Validation failed', parseResult.error.flatten().fieldErrors, 400);
  }

  const { paused, reason, scope } = parseResult.data;
  const userId = await getAuthenticatedUserId();
  const targetTenantId = scope === 'tenant' ? tenantId : null;

  try {
    const success = await withTenant(tenantId, (client) =>
      setRepricingPause(targetTenantId, paused, reason, userId, client),
    );
    if (!success) {
      return apiError('Failed to set pause state', null, 500);
    }

    return apiSuccess({ paused, reason, scope });
  } catch (err) {
    console.error('[api/repricing/pause] error:', err);
    return apiError('Failed to set pause state', null, 500);
  }
}

/**
 * GET /api/repricing/pause
 * Whether repricing is paused for the caller's workspace (global pause included).
 */
export async function GET() {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return apiError('Unauthorized', null, 401);
  }

  try {
    const paused = await withTenant(tenantId, (client) => isRepricingPaused(tenantId, client));
    return apiSuccess({ paused, scope: 'tenant' });
  } catch (err) {
    console.error('[api/repricing/pause] GET error:', err);
    return apiError('Failed to get pause state', null, 500);
  }
}
