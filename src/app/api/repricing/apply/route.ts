import type { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { z } from 'zod';
import { applySuggestion, approveSuggestion, rejectSuggestion } from '@/lib/repricing/engine';
import { withTenant } from '@/lib/db/index';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getAuthenticatedUserId } from '@/lib/auth/session-user';

/**
 * Schema for applying repricing suggestion
 */
const ApplySuggestionSchema = z.object({
  suggestionId: z.string().uuid(),
  dryRun: z.boolean().default(false),
});

const ReviewSuggestionSchema = z.object({
  suggestionId: z.string().uuid(),
  action: z.enum(['approve', 'reject']),
});

async function readJson(req: NextRequest): Promise<{ ok: true; body: unknown } | { ok: false }> {
  try {
    return { ok: true, body: await req.json() };
  } catch {
    return { ok: false };
  }
}

/**
 * POST /api/repricing/apply
 * Apply an approved repricing suggestion belonging to the caller's tenant.
 */
export async function POST(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return apiError('Unauthorized', null, 401);
  }

  const parsedJson = await readJson(req);
  if (!parsedJson.ok) {
    return apiError('Invalid JSON request body', null, 400);
  }

  const parseResult = ApplySuggestionSchema.safeParse(parsedJson.body);
  if (!parseResult.success) {
    return apiError('Validation failed', parseResult.error.flatten().fieldErrors, 400);
  }

  const { suggestionId, dryRun } = parseResult.data;

  try {
    if (dryRun) {
      // Dry run - just approve without applying
      const approved = await withTenant(tenantId, (client) =>
        approveSuggestion(tenantId, suggestionId, client),
      );
      if (!approved) {
        return apiError('Suggestion not found or not pending', null, 404);
      }
      return apiSuccess({ suggestionId, dryRun: true, applied: false });
    }

    const userId = await getAuthenticatedUserId();
    const applied = await withTenant(tenantId, (client) =>
      applySuggestion(tenantId, suggestionId, userId, client),
    );
    if (!applied) {
      return apiError('Suggestion not found or not approved', null, 404);
    }

    return apiSuccess({ suggestionId, dryRun: false, applied: true });
  } catch (err) {
    console.error('[api/repricing/apply] error:', err);
    return apiError('Failed to apply suggestion', null, 500);
  }
}

/**
 * PATCH /api/repricing/apply
 * Approve or reject a pending suggestion belonging to the caller's tenant.
 */
export async function PATCH(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) {
    return apiError('Unauthorized', null, 401);
  }

  const parsedJson = await readJson(req);
  if (!parsedJson.ok) {
    return apiError('Invalid JSON request body', null, 400);
  }

  const parseResult = ReviewSuggestionSchema.safeParse(parsedJson.body);
  if (!parseResult.success) {
    return apiError('Validation failed', parseResult.error.flatten().fieldErrors, 400);
  }

  const { suggestionId, action } = parseResult.data;

  try {
    const updated = await withTenant(tenantId, (client) =>
      action === 'approve'
        ? approveSuggestion(tenantId, suggestionId, client)
        : rejectSuggestion(tenantId, suggestionId, client),
    );
    if (!updated) {
      return apiError('Suggestion not found or not pending', null, 404);
    }
    return apiSuccess({ suggestionId, status: action === 'approve' ? 'approved' : 'rejected' });
  } catch (err) {
    console.error('[api/repricing/apply] PATCH error:', err);
    return apiError('Failed to update suggestion', null, 500);
  }
}
