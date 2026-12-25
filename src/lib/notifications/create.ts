/**
 * createNotice: the one way anything posts to the inbox.
 *
 * Fans a notice out to the workspace's users (or one user), joins repeats into
 * a grouped notice, and NEVER throws: a notice that fails to post must not
 * break the registration, sync or worker job that produced it.
 */

import { withTenant } from '@/lib/db/index';
import { sendBrowserAlerts } from './channels/push';
import { channelOn, type ChannelMatrix, type NoticeSeverity, type NoticeSource, type NoticeType } from './types';

const TITLE_MAX = 160;
const BODY_MAX = 500;

export interface NoticeInput {
  tenantId: string;
  /** Omit to notify every user in the workspace. */
  userId?: string;
  type: NoticeType;
  severity?: NoticeSeverity;
  source: NoticeSource;
  title: string;
  body?: string;
  link?: string;
  /** Repeats with the same key (unread, within 24 h) join one notice. */
  groupKey?: string;
  /** How many events this call stands for (default 1). Added to the group's count. */
  count?: number;
  /** Title for a grouped notice of `n` events. */
  groupTitle?: (count: number) => string;
}

export interface CreatedNotice {
  id: string;
  tenantId: string;
  userId: string;
  type: NoticeType;
  title: string;
  source: NoticeSource;
  link: string | null;
  pushedAt: string | null;
  isRegroup: boolean;
}

export interface CreateDeps {
  afterCreate?: (rows: CreatedNotice[]) => Promise<void>;
}

const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);

export async function createNotice(input: NoticeInput, deps: CreateDeps = {}): Promise<CreatedNotice[]> {
  let created: CreatedNotice[] = [];
  try {
    created = await withTenant(input.tenantId, async (client) => {
      const params: unknown[] = [input.tenantId];
      let userFilter = '';
      if (input.userId) {
        params.push(input.userId);
        userFilter = ' AND u.id = $2';
      }
      const users = await client.query<{ id: string; channels: ChannelMatrix | null }>(
        `SELECT u.id, p.channels
           FROM users u LEFT JOIN notification_prefs p ON p.user_id = u.id
          WHERE u.tenant_id = $1${userFilter}`,
        params,
      );

      const count = Math.max(1, input.count ?? 1);
      const body = input.body === undefined ? null : cut(input.body, BODY_MAX);
      const rows: CreatedNotice[] = [];

      for (const user of users.rows) {
        if (!channelOn(user.channels ?? {}, input.type, 'inapp')) continue;

        if (input.groupKey) {
          const existing = await client.query<{ id: string; group_count: number; pushed_at: string | null }>(
            `SELECT id, group_count, pushed_at
               FROM notifications
              WHERE user_id = $1 AND group_key = $2 AND read_at IS NULL
                AND created_at > now() - interval '24 hours'
              ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
            [user.id, input.groupKey],
          );
          const hit = existing.rows[0];
          if (hit) {
            const total = hit.group_count + count;
            const title = cut(input.groupTitle ? input.groupTitle(total) : input.title, TITLE_MAX);
            await client.query(
              `UPDATE notifications
                  SET group_count = $3, title = $4, updated_at = now(), dismissed_at = NULL,
                      emailed_at = NULL, whatsapp_at = NULL
                WHERE id = $1 AND user_id = $2`,
              [hit.id, user.id, total, title],
            );
            rows.push({
              id: hit.id,
              tenantId: input.tenantId,
              userId: user.id,
              type: input.type,
              title,
              source: input.source,
              link: input.link ?? null,
              pushedAt: hit.pushed_at,
              isRegroup: true,
            });
            continue;
          }
        }

        const title = cut(count > 1 && input.groupTitle ? input.groupTitle(count) : input.title, TITLE_MAX);
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO notifications
             (tenant_id, user_id, type, severity, source, title, body, link, group_key, group_count)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [
            input.tenantId,
            user.id,
            input.type,
            input.severity ?? 'info',
            input.source,
            title,
            body,
            input.link ?? null,
            input.groupKey ?? null,
            count,
          ],
        );
        rows.push({
          id: inserted.rows[0].id,
          tenantId: input.tenantId,
          userId: user.id,
          type: input.type,
          title,
          source: input.source,
          link: input.link ?? null,
          pushedAt: null,
          isRegroup: false,
        });
      }
      return rows;
    });
  } catch (err) {
    console.error('[notifications] could not post notice:', (err as Error).message);
    return [];
  }

  const afterCreate = deps.afterCreate ?? sendBrowserAlerts;
  if (created.length > 0) {
    try {
      await afterCreate(created);
    } catch (err) {
      console.error('[notifications] afterCreate failed:', (err as Error).message);
    }
  }
  return created;
}
