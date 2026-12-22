/**
 * Delivery runner: the "you've been away" channels (email now; WhatsApp,
 * retention and the Connect-eBay nudge join in later tasks).
 *
 * Runs from the worker and from /api/notifications/deliver, and may overlap
 * itself, so every send is claimed first with a single UPDATE: a second run
 * that races the first claims nothing.
 */

import { withTenant } from '@/lib/db/index';
import { buildDigest, emailConfigured, sendEmail as sendSmtp, type EmailMessage } from './channels/email';
import { digestDue } from './rules';
import { NOTICE_TYPES, channelOn, type ChannelMatrix } from './types';

export interface DeliveryDeps {
  sendEmail?: (to: string, msg: EmailMessage) => Promise<boolean>;
  sendWhatsApp?: (to: string, count: number, firstTitle: string, url: string) => Promise<boolean>;
}

export interface DeliveryResult {
  emails: number;
  whatsapp: number;
  nudges: number;
  purged: number;
}

interface EmailUser {
  id: string;
  email: string;
  last_seen_at: Date | string | null;
  channels: ChannelMatrix | null;
  last_digest_at: Date | string | null;
}

const toDate = (v: Date | string | null | undefined) => (v ? new Date(v) : null);

const USERS_WITH_EMAIL = `
  SELECT u.id, u.email, u.last_seen_at, p.channels, p.last_digest_at
    FROM users u JOIN notification_prefs p ON p.user_id = u.id
   WHERE u.tenant_id = $1 AND p.email_enabled = true`;

const OLDEST_WAITING = `
  SELECT min(updated_at) AS oldest FROM notifications
   WHERE user_id = $1 AND read_at IS NULL AND dismissed_at IS NULL AND emailed_at IS NULL
     AND type = ANY($2::text[])`;

// One email per user per hour: only the run that moves last_digest_at gets to send.
const CLAIM_HOUR = `
  UPDATE notification_prefs SET last_digest_at = $2
   WHERE user_id = $1 AND (last_digest_at IS NULL OR last_digest_at < $2::timestamptz - interval '60 minutes')
  RETURNING 1`;

const CLAIM_ROWS = `
  UPDATE notifications SET emailed_at = $2
   WHERE id IN (
     SELECT id FROM notifications
      WHERE user_id = $1 AND read_at IS NULL AND dismissed_at IS NULL AND emailed_at IS NULL
        AND updated_at < $2::timestamptz - interval '10 minutes' AND type = ANY($3::text[])
      ORDER BY updated_at LIMIT 50 FOR UPDATE SKIP LOCKED)
  RETURNING id, title, link`;

const RESTORE_HOUR = 'UPDATE notification_prefs SET last_digest_at = $2 WHERE user_id = $1';
const UNCLAIM_ROWS = 'UPDATE notifications SET emailed_at = NULL WHERE id = ANY($1::uuid[])';

async function emailOneUser(
  tenantId: string,
  u: EmailUser,
  now: Date,
  send: (to: string, msg: EmailMessage) => Promise<boolean>,
  baseUrl: string,
): Promise<boolean> {
  const types = NOTICE_TYPES.filter((t) => channelOn(u.channels ?? {}, t, 'email'));
  if (types.length === 0) return false;
  const previous = toDate(u.last_digest_at);

  const claimed = await withTenant(tenantId, async (c) => {
    const oldest = (await c.query<{ oldest: Date | string | null }>(OLDEST_WAITING, [u.id, types])).rows[0]?.oldest;
    const due = digestDue({
      oldestUnsentAt: toDate(oldest),
      lastSeenAt: toDate(u.last_seen_at),
      lastSentAt: previous,
      now,
    });
    if (!due) return null;
    if (!(await c.query(CLAIM_HOUR, [u.id, now])).rowCount) return null; // another run got there first
    const rows = await c.query<{ id: string; title: string; link: string | null }>(CLAIM_ROWS, [u.id, now, types]);
    if (!rows.rowCount) {
      await c.query(RESTORE_HOUR, [u.id, previous]); // nothing old enough yet: keep the hour free
      return null;
    }
    return rows.rows;
  });
  if (!claimed) return false;

  let sent = false;
  try {
    sent = await send(u.email, buildDigest(claimed, baseUrl));
  } catch (err) {
    console.error('[notifications] digest send threw:', (err as Error).message);
  }
  if (!sent) {
    await withTenant(tenantId, async (c) => {
      await c.query(UNCLAIM_ROWS, [claimed.map((r) => r.id)]);
      await c.query(RESTORE_HOUR, [u.id, previous]);
    });
    return false;
  }
  return true;
}

async function runEmail(tenantId: string, now: Date, deps: DeliveryDeps): Promise<number> {
  const send = deps.sendEmail ?? sendSmtp;
  if (!deps.sendEmail && !emailConfigured()) return 0;
  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';

  const users = await withTenant(tenantId, async (c) => (await c.query<EmailUser>(USERS_WITH_EMAIL, [tenantId])).rows);
  let sent = 0;
  for (const u of users) {
    try {
      if (await emailOneUser(tenantId, u, now, send, baseUrl)) sent++;
    } catch (err) {
      console.error('[notifications] email digest failed for a user:', (err as Error).message);
    }
  }
  return sent;
}

export async function runDelivery(
  tenantId: string,
  now: Date = new Date(),
  deps: DeliveryDeps = {},
): Promise<DeliveryResult> {
  const result: DeliveryResult = { emails: 0, whatsapp: 0, nudges: 0, purged: 0 };
  try {
    result.emails = await runEmail(tenantId, now, deps);
  } catch (err) {
    console.error('[notifications] email delivery failed:', (err as Error).message);
  }
  return result;
}
