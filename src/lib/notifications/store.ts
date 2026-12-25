/** Inbox queries. Every statement is scoped by user as well as by RLS. */

import { withTenant } from '@/lib/db/index';
import type { Notice, NoticeType } from './types';

interface Row {
  id: string;
  type: NoticeType;
  severity: Notice['severity'];
  source: Notice['source'];
  title: string;
  body: string | null;
  link: string | null;
  group_key: string | null;
  group_count: number;
  created_at: Date | string;
  updated_at: Date | string;
  read_at: Date | string | null;
  dismissed_at: Date | string | null;
}

const iso = (d: Date | string | null): string | null => (d === null ? null : new Date(d).toISOString());

const toNotice = (r: Row): Notice => ({
  id: r.id,
  type: r.type,
  severity: r.severity,
  source: r.source,
  title: r.title,
  body: r.body,
  link: r.link,
  groupKey: r.group_key,
  groupCount: r.group_count,
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
  readAt: iso(r.read_at),
  dismissedAt: iso(r.dismissed_at),
});

export interface ListOptions {
  filter: 'all' | 'unread';
  type?: NoticeType;
  includeDismissed?: boolean;
  limit: number;
  /** Return notices updated before this ISO time (for "load more"). */
  before?: string;
}

export async function listNotices(tenantId: string, userId: string, o: ListOptions): Promise<Notice[]> {
  const where = ['user_id = $1'];
  const params: unknown[] = [userId];
  if (!o.includeDismissed) where.push('dismissed_at IS NULL');
  if (o.filter === 'unread') where.push('read_at IS NULL');
  if (o.type) {
    params.push(o.type);
    where.push(`type = $${params.length}`);
  }
  if (o.before) {
    params.push(o.before);
    where.push(`updated_at < $${params.length}`);
  }
  params.push(o.limit);
  const res = await withTenant(tenantId, (client) =>
    client.query<Row>(
      `SELECT id, type, severity, source, title, body, link, group_key, group_count,
              created_at, updated_at, read_at, dismissed_at
         FROM notifications
        WHERE ${where.join(' AND ')}
        ORDER BY updated_at DESC
        LIMIT $${params.length}`,
      params,
    ),
  );
  return res.rows.map(toNotice);
}

export async function unreadCount(tenantId: string, userId: string): Promise<number> {
  const res = await withTenant(tenantId, (client) =>
    client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notifications
        WHERE user_id = $1 AND read_at IS NULL AND dismissed_at IS NULL`,
      [userId],
    ),
  );
  return Number(res.rows[0]?.n ?? 0);
}

export async function markRead(tenantId: string, userId: string, ids: string[] | 'all'): Promise<number> {
  const res = await withTenant(tenantId, (client) =>
    ids === 'all'
      ? client.query(
          `UPDATE notifications SET read_at = now()
            WHERE user_id = $1 AND read_at IS NULL`,
          [userId],
        )
      : client.query(
          `UPDATE notifications SET read_at = now()
            WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::uuid[])`,
          [userId, ids],
        ),
  );
  return res.rowCount ?? 0;
}

export async function setDismissed(
  tenantId: string,
  userId: string,
  id: string,
  dismissed: boolean,
): Promise<boolean> {
  const res = await withTenant(tenantId, (client) =>
    client.query(
      `UPDATE notifications SET dismissed_at = ${dismissed ? 'now()' : 'NULL'}
        WHERE id = $1 AND user_id = $2`,
      [id, userId],
    ),
  );
  return (res.rowCount ?? 0) > 0;
}

/** Called by the browser's visible-tab check; drives "active" detection. */
export async function touchSeen(tenantId: string, userId: string): Promise<void> {
  await withTenant(tenantId, (client) =>
    client.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [userId]),
  );
}
