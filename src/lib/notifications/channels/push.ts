/**
 * Browser alerts (Web Push). Only a title, the source and a link ever leave
 * GhostCart this way: never a notice body, buyer name or message text.
 *
 * Nothing here may throw into the caller: a push that fails must not break
 * the sync or job that posted the notice.
 */

import { sendNotification } from 'web-push';
import { withTenant } from '@/lib/db/index';
import type { CreatedNotice } from '../create';
import { PUSH_REGROUP_MS, isActive } from '../rules';
import { channelOn, type ChannelMatrix, type NoticeSource } from '../types';

export function pushConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.WEB_PUSH_PUBLIC_KEY && env.WEB_PUSH_PRIVATE_KEY && env.WEB_PUSH_SUBJECT);
}

const SOURCE_BODY: Record<NoticeSource, string> = {
  ebay: 'eBay',
  aliexpress: 'AliExpress',
  whatsapp: 'WhatsApp',
  ghostcart: 'GhostCart',
};

const TITLE_MAX = 80;

// The browser hands GhostCart the address to POST each alert to. A signed-in user could hand over
// any https address and make the server call it, so only the real browser push services are accepted.
const PUSH_HOSTS = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);
const PUSH_HOST_SUFFIXES = ['.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];

/** True when `endpoint` is an https address on a known push service (or a host the operator added). */
export function isPushEndpointAllowed(endpoint: string, env: NodeJS.ProcessEnv = process.env): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const extra = (env.WEB_PUSH_EXTRA_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (extra.includes(url.host.toLowerCase())) return true;
  if (url.port !== '' && url.port !== '443') return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/** Only same-site paths: a push must never be able to send someone to another site. */
function safeUrl(link: string | null): string {
  return link && /^\/(?![/\\])/.test(link) ? link : '/notifications';
}

export function buildPushPayload(n: { title: string; source: NoticeSource; link: string | null }): string {
  const title = n.title.length > TITLE_MAX ? `${n.title.slice(0, TITLE_MAX - 1)}…` : n.title;
  return JSON.stringify({ title, body: SOURCE_BODY[n.source], url: safeUrl(n.link) });
}

interface Sub {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;

function vapid() {
  return {
    subject: process.env.WEB_PUSH_SUBJECT as string,
    publicKey: process.env.WEB_PUSH_PUBLIC_KEY as string,
    privateKey: process.env.WEB_PUSH_PRIVATE_KEY as string,
  };
}

/** Send to one subscription and keep its bookkeeping honest. True when the push service accepted it. */
async function pushOne(query: Query, sub: Sub, payload: string, now: Date): Promise<boolean> {
  if (!isPushEndpointAllowed(sub.endpoint)) {
    // Saved before this check existed, or not a push service at all: never call it.
    await query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
    return false;
  }
  try {
    await sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      payload,
      { vapidDetails: vapid(), TTL: 3600, timeout: 10_000 },
    );
    await query('UPDATE push_subscriptions SET last_success_at = $2, failure_count = 0 WHERE id = $1', [sub.id, now]);
    return true;
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) {
      // The browser unsubscribed or the subscription expired: it will never work again.
      await query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
    } else {
      await query('UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE id = $1', [sub.id]);
    }
    return false;
  }
}

/** The default `afterCreate` of createNotice: push new notices to users who are away. */
export async function sendBrowserAlerts(rows: CreatedNotice[], now: Date = new Date()): Promise<void> {
  if (!pushConfigured() || rows.length === 0) return;
  try {
    const byTenant = new Map<string, CreatedNotice[]>();
    for (const r of rows) byTenant.set(r.tenantId, [...(byTenant.get(r.tenantId) ?? []), r]);

    for (const [tenantId, batch] of byTenant) {
      await withTenant(tenantId, async (client) => {
        const query: Query = (sql, params) => client.query(sql, params);
        const userIds = [...new Set(batch.map((r) => r.userId))];
        const users = (
          await query(
            `SELECT u.id, u.last_seen_at, p.channels
               FROM users u LEFT JOIN notification_prefs p ON p.user_id = u.id
              WHERE u.id = ANY($1::uuid[])`,
            [userIds],
          )
        ).rows as { id: string; last_seen_at: string | null; channels: ChannelMatrix | null }[];
        const subs = (
          await query(
            'SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ANY($1::uuid[])',
            [userIds],
          )
        ).rows as Sub[];

        for (const row of batch) {
          const user = users.find((u) => u.id === row.userId);
          if (!user) continue;
          if (isActive(user.last_seen_at ? new Date(user.last_seen_at) : null, now)) continue;
          if (!channelOn(user.channels ?? {}, row.type, 'browser')) continue;
          if (row.isRegroup && row.pushedAt && now.getTime() - new Date(row.pushedAt).getTime() < PUSH_REGROUP_MS) {
            continue;
          }
          const mine = subs.filter((s) => s.user_id === row.userId);
          if (mine.length === 0) continue;

          const payload = buildPushPayload(row);
          let delivered = false;
          for (const sub of mine) delivered = (await pushOne(query, sub, payload, now)) || delivered;
          if (delivered) {
            await query('UPDATE notifications SET pushed_at = $2 WHERE id = $1 AND user_id = $3', [row.id, now, row.userId]);
          }
        }
      });
    }
  } catch (err) {
    console.error('[notifications] browser alerts failed:', (err as Error).message);
  }
}

/** "Send a test" in Settings: goes to every browser the user turned on, active or not. */
export async function sendTestPush(tenantId: string, userId: string): Promise<boolean> {
  if (!pushConfigured()) return false;
  try {
    return await withTenant(tenantId, async (client) => {
      const query: Query = (sql, params) => client.query(sql, params);
      const subs = (
        await query('SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1', [userId])
      ).rows as Sub[];
      const payload = buildPushPayload({ title: 'GhostCart test alert', source: 'ghostcart', link: '/settings' });
      let ok = false;
      for (const sub of subs) ok = (await pushOne(query, sub, payload, new Date())) || ok;
      return ok;
    });
  } catch (err) {
    console.error('[notifications] test push failed:', (err as Error).message);
    return false;
  }
}
