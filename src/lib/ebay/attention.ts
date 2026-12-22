/**
 * "Needs attention": which of the seller's listings are worth a look, each
 * announced once. ebay_attention remembers what was announced; a listing is
 * news again after it stops meeting the rule and later meets it again, or
 * after it has met it for REANNOUNCE_DAYS.
 */

import { withTenant } from '@/lib/db/index';
import { postAttentionNotice } from '@/lib/notifications/sources/ebay';

export const MIN_WATCHERS = 5;
export const WATCHED_MIN_DAYS = 7;
export const FAST_UNITS = 3;
export const FAST_HOURS = 24;
export const REANNOUNCE_DAYS = 14;

export type AttentionRule = 'watched' | 'selling_fast';

export interface AttentionItem {
  itemId: string;
  title: string;
  /** Watchers, or units sold in the last 24 hours. */
  n: number;
}

const HOUR = 3_600_000;
const before = (now: Date, ms: number) => new Date(now.getTime() - ms);

const RULES: Record<AttentionRule, { sql: string; params: (now: Date) => unknown[] }> = {
  watched: {
    sql: `
      SELECT l.item_id, l.title, l.watch_count AS n
        FROM ebay_listings l
       WHERE l.tenant_id = $1 AND l.status = 'active' AND l.watch_count >= $2 AND l.start_time <= $3
         AND NOT EXISTS (
           SELECT 1 FROM ebay_order_lines ol
             JOIN ebay_orders o ON o.tenant_id = ol.tenant_id AND o.order_id = ol.order_id
            WHERE ol.tenant_id = l.tenant_id AND ol.item_id = l.item_id
              AND NOT o.cancelled AND o.ordered_at > $3)`,
    params: (now) => [MIN_WATCHERS, before(now, WATCHED_MIN_DAYS * 24 * HOUR)],
  },
  selling_fast: {
    sql: `
      SELECT ol.item_id, max(ol.title) AS title, sum(ol.quantity)::int AS n
        FROM ebay_order_lines ol
        JOIN ebay_orders o ON o.tenant_id = ol.tenant_id AND o.order_id = ol.order_id
       WHERE ol.tenant_id = $1 AND ol.item_id IS NOT NULL AND NOT o.cancelled AND o.ordered_at > $3
       GROUP BY ol.item_id
      HAVING sum(ol.quantity) >= $2`,
    params: (now) => [FAST_UNITS, before(now, FAST_HOURS * HOUR)],
  },
};

/** The listings that newly meet a rule, highest number first. They count as announced from here on. */
export async function evaluateRule(tenantId: string, rule: AttentionRule, now: Date): Promise<AttentionItem[]> {
  const { sql, params } = RULES[rule];
  return withTenant(tenantId, async (client) => {
    const found = await client.query<{ item_id: string; title: string; n: number }>(sql, [tenantId, ...params(now)]);
    const ids = found.rows.map((r) => r.item_id);

    await client.query(
      `UPDATE ebay_attention SET cleared_at = $3
        WHERE tenant_id = $1 AND rule = $2 AND cleared_at IS NULL AND NOT (item_id = ANY($4::text[]))`,
      [tenantId, rule, now, ids],
    );
    if (ids.length === 0) return [];

    // Atomic: two overlapping runs can't both get the same listing back from RETURNING.
    const fresh = await client.query<{ item_id: string }>(
      `INSERT INTO ebay_attention AS a (tenant_id, rule, item_id, announced_at)
       SELECT $1, $2, unnest($4::text[]), $3
       ON CONFLICT (tenant_id, rule, item_id)
       DO UPDATE SET announced_at = EXCLUDED.announced_at, cleared_at = NULL
         WHERE a.cleared_at IS NOT NULL OR a.announced_at <= $5
       RETURNING item_id`,
      [tenantId, rule, now, ids, before(now, REANNOUNCE_DAYS * 24 * HOUR)],
    );
    const isNew = new Set(fresh.rows.map((r) => r.item_id));
    return found.rows
      .filter((r) => isNew.has(r.item_id))
      .map((r) => ({ itemId: r.item_id, title: r.title, n: r.n }))
      .sort((a, b) => b.n - a.n);
  });
}

/** Check the rules and post what is new. Never throws: this must not undo a good sync. */
export async function runAttention(tenantId: string, rules: AttentionRule[], now: Date): Promise<void> {
  for (const rule of rules) {
    try {
      await postAttentionNotice(tenantId, rule, await evaluateRule(tenantId, rule, now));
    } catch (err) {
      console.error(`[ebay attention] ${rule} failed:`, (err as Error).message);
    }
  }
}
