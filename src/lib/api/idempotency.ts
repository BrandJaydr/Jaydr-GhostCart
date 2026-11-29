/**
 * Idempotency Helper — Stage 2
 *
 * Hybrid idempotency enforcement:
 *  1. API layer duplicate detection for fast UX feedback (409 Conflict).
 *  2. DB UNIQUE(source_url) constraint as the safety net.
 *
 * Reference: Production Blueprint §6.1 (idempotency keys)
 */

import { db } from '@/lib/db/index';
import type { PoolClient } from 'pg';
import { createHash } from 'node:crypto';

/**
 * Check whether a product with the given source_url already exists for the tenant.
 *
 * Queries `products` under the tenant's RLS context (set by the caller).
 * This is a fast pre-enqueue guard; the DB unique constraint is the safety net.
 */
export async function checkDuplicateSourceUrl(
  tenantId: string,
  sourceUrl: string | null | undefined,
  client: Pick<PoolClient, 'query'> = db,
): Promise<boolean> {
  // IS NOT DISTINCT FROM treats two NULLs as equal; plain `=` would never match
  // a NULL source_url and would allow duplicate imports for the same tenant.
  const result = await client.query(
    'SELECT 1 FROM products WHERE tenant_id = $1 AND source_url IS NOT DISTINCT FROM $2 LIMIT 1',
    [tenantId, sourceUrl ?? null],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Generate a deterministic idempotency key.
 *
 * Uses SHA-256 so the key is stable across retries for the same inputs.
 */
export function generateIdempotencyKey(
  operation: string,
  params: Record<string, unknown>,
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify({ operation, params }))
    .digest('hex');
  return `${operation}:${digest}`;
}
