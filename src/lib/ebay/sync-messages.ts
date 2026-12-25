/**
 * Find out whether buyers have written since the last sync, so the inbox can say
 * "New eBay buyer message". Only ids, times and the read flag are ever read or
 * stored: no sender, subject or text.
 *
 * Each message is announced once: its id goes into ebay_messages_seen, and only
 * ids that were not there before (and are still unread) count as news. The
 * first run records what is already in the inbox and announces none of it.
 */

import { withTenant } from '@/lib/db/index';
import { fetchMessageHeaders } from '@/lib/adapters/ebay/messages';
import { EbayTradingError } from '@/lib/adapters/ebay/trading';
import { EbaySyncError, getEbayAccess, markNeedsReconnect, type ConnectionDeps } from '@/lib/ebay/connection';

export const FIRST_MESSAGES_LOOKBACK_DAYS = 7;
const OVERLAP_MS = 60 * 60 * 1000;
const NEXT_POLL_MS = 15 * 60 * 1000;

export interface MessageSyncDeps extends ConnectionDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface MessageSyncSummary {
  /** Unread messages seen for the first time in this run. */
  newMessages: number;
  /** True when no earlier messages sync had completed: this run read history, not news. */
  firstRun: boolean;
}

export async function syncEbayMessages(tenantId: string, deps: MessageSyncDeps = {}): Promise<MessageSyncSummary> {
  const now = deps.now ?? (() => new Date());
  const runStart = now();
  const access = await getEbayAccess(tenantId, deps);

  try {
    const state = await withTenant(tenantId, (client) =>
      client.query(
        `SELECT last_polled_at FROM polling_state
          WHERE tenant_id = $1 AND marketplace = 'ebay' AND resource_type = 'messages'`,
        [tenantId],
      ),
    );
    const last = state.rows[0]?.last_polled_at ? new Date(state.rows[0].last_polled_at as string) : null;
    const since = last
      ? new Date(last.getTime() - OVERLAP_MS)
      : new Date(runStart.getTime() - FIRST_MESSAGES_LOOKBACK_DAYS * 86_400_000);

    const headers = await fetchMessageHeaders({
      ...access,
      since: since.toISOString(),
      fetchImpl: deps.fetchImpl,
      sleep: deps.sleep,
    });
    const unread = new Set(headers.filter((h) => !h.read).map((h) => h.messageId));
    const ids = [...new Set(headers.map((h) => h.messageId))];

    const newMessages = await withTenant(tenantId, async (client) => {
      let fresh: string[] = [];
      if (ids.length > 0) {
        // Atomic: two overlapping syncs can't both get the same id back from RETURNING.
        const inserted = await client.query<{ message_id: string }>(
          `INSERT INTO ebay_messages_seen (tenant_id, message_id)
           SELECT $1, unnest($2::text[])
           ON CONFLICT (tenant_id, message_id) DO NOTHING
           RETURNING message_id`,
          [tenantId, ids],
        );
        fresh = inserted.rows.map((r) => r.message_id);
      }
      await client.query(
        `INSERT INTO polling_state (tenant_id, marketplace, resource_type, last_polled_at, next_poll_at)
         VALUES ($1, 'ebay', 'messages', $2, $3)
         ON CONFLICT (tenant_id, marketplace, resource_type)
         DO UPDATE SET last_polled_at = EXCLUDED.last_polled_at, next_poll_at = EXCLUDED.next_poll_at`,
        [tenantId, runStart, new Date(runStart.getTime() + NEXT_POLL_MS)],
      );
      return fresh.filter((id) => unread.has(id)).length;
    });

    return { newMessages, firstRun: last === null };
  } catch (err) {
    if (err instanceof EbayTradingError) {
      if (err.needsReconnect) {
        await markNeedsReconnect(tenantId, 'eBay rejected the saved connection when reading messages.');
        throw new EbaySyncError('eBay rejected the saved connection. Reconnect eBay to continue.', 'needs_reconnect');
      }
      throw new EbaySyncError(err.message, 'ebay_error');
    }
    throw err;
  }
}
