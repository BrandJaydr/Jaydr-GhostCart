/**
 * When each seller's eBay account is next read. Two clocks per seller, kept as
 * polling_state rows: "light" (orders and buyer messages) and "full" (listings
 * too). The light row is also the lock: a run owns a seller only after moving
 * it, so overlapping runs never sync the same seller, and a run that dies just
 * leaves the seller due again when the claim window ends.
 */

import type { PoolClient } from 'pg';
import { withTenant } from '@/lib/db/index';

const MINUTE = 60_000;
export const LIGHT_MS = 15 * MINUTE;
export const FULL_MS = 60 * MINUTE;
export const CLAIM_MS = 10 * MINUTE;
/** A ping that lands just before a clock counts, or 15 minutes would become 30. Also in migration 0030. */
export const GRACE_MS = 2 * MINUTE;
export const MAX_BACKOFF_MS = 120 * MINUTE;

export type SyncScope = 'light' | 'full';
type Clock = 'sync_light' | 'sync_full';

export interface Claim {
  scope: SyncScope;
  /** True when the last run of both clocks succeeded, so a failure now is news. */
  firstFailure: boolean;
}

const after = (now: Date, ms: number) => new Date(now.getTime() + ms);

/** How long to wait after this many failures in a row. */
export function backoffMs(failures: number): number {
  return Math.min(LIGHT_MS * 2 ** (failures - 1), MAX_BACKOFF_MS);
}

/** Take a clock if it is due. Null when it isn't, or when another run took it. */
async function claimClock(client: PoolClient, tenantId: string, clock: Clock, now: Date): Promise<{ failures: number } | null> {
  const r = await client.query<{ failures: number }>(
    `INSERT INTO polling_state (tenant_id, marketplace, resource_type, last_polled_at, next_poll_at)
     VALUES ($1, 'ebay', $2, $3, $4)
     ON CONFLICT (tenant_id, marketplace, resource_type)
     DO UPDATE SET last_polled_at = EXCLUDED.last_polled_at, next_poll_at = EXCLUDED.next_poll_at
       WHERE polling_state.next_poll_at <= $5
     RETURNING failures`,
    [tenantId, clock, now, after(now, CLAIM_MS), after(now, GRACE_MS)],
  );
  return r.rows[0] ?? null;
}

/** Claim a due seller. Null when the seller isn't due or another run has them. */
export async function claimSeller(tenantId: string, now: Date): Promise<Claim | null> {
  return withTenant(tenantId, async (client) => {
    const light = await claimClock(client, tenantId, 'sync_light', now);
    if (!light) return null;
    const full = await claimClock(client, tenantId, 'sync_full', now);
    let fullFailures = full?.failures ?? 0;
    if (!full) {
      const r = await client.query<{ failures: number }>(
        `SELECT failures FROM polling_state
          WHERE tenant_id = $1 AND marketplace = 'ebay' AND resource_type = $2`,
        [tenantId, 'sync_full'],
      );
      fullFailures = r.rows[0]?.failures ?? 0;
    }
    return { scope: full ? 'full' : 'light', firstFailure: light.failures === 0 && fullFailures === 0 };
  });
}

export async function recordSuccess(tenantId: string, scope: SyncScope, now: Date): Promise<void> {
  const clocks: [Clock, number][] = [['sync_light', LIGHT_MS]];
  if (scope === 'full') clocks.push(['sync_full', FULL_MS]);
  await withTenant(tenantId, async (client) => {
    for (const [clock, ms] of clocks) {
      await client.query(
        `UPDATE polling_state SET next_poll_at = $3, failures = 0
          WHERE tenant_id = $1 AND marketplace = 'ebay' AND resource_type = $2`,
        [tenantId, clock, after(now, ms)],
      );
    }
  });
}

/**
 * Back off the clock that failed. After a failed full sync the light clock is
 * left due, so orders keep coming in while eBay's listings service is down.
 */
export async function recordFailure(tenantId: string, scope: SyncScope, now: Date): Promise<void> {
  const failed: Clock = scope === 'full' ? 'sync_full' : 'sync_light';
  await withTenant(tenantId, async (client) => {
    const setNext = (clock: Clock, at: Date) =>
      client.query(
        `UPDATE polling_state SET next_poll_at = $3
          WHERE tenant_id = $1 AND marketplace = 'ebay' AND resource_type = $2`,
        [tenantId, clock, at],
      );
    const r = await client.query<{ failures: number }>(
      `UPDATE polling_state SET failures = failures + 1
        WHERE tenant_id = $1 AND marketplace = 'ebay' AND resource_type = $2
        RETURNING failures`,
      [tenantId, failed],
    );
    await setNext(failed, after(now, backoffMs(r.rows[0]?.failures ?? 1)));
    if (scope === 'full') await setNext('sync_light', now);
  });
}
