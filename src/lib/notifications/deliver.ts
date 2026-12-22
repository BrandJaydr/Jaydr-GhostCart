/**
 * Delivery runner: the "you've been away" channels (email now; WhatsApp joins
 * in a later task), retention, and the one-time Connect-eBay nudge.
 *
 * Runs from the worker and from /api/notifications/deliver, and may overlap
 * itself, so every send is claimed first with a single UPDATE: a second run
 * that races the first claims nothing.
 */

import { db, withTenant } from '@/lib/db/index';
import { createNotice } from './create';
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

// Read notices are deleted after 90 days. The Connect-eBay nudge is the exception: it is the
// record that the nudge was already shown, so deleting it would make the nudge come back.
const PURGE = `
  DELETE FROM notifications
   WHERE read_at IS NOT NULL AND read_at < $1::timestamptz - interval '90 days'
     AND group_key IS DISTINCT FROM 'nudge-connect-ebay'`;

const NUDGE_DUE = `
  SELECT 1 FROM tenants t
   WHERE t.id = $1 AND t.created_at < $2::timestamptz - interval '1 day'
     AND NOT EXISTS (SELECT 1 FROM marketplace_connections c WHERE c.tenant_id = t.id AND c.marketplace = 'ebay')
     AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.tenant_id = t.id AND n.group_key = 'nudge-connect-ebay')`;

async function runPurge(tenantId: string, now: Date): Promise<number> {
  return withTenant(tenantId, async (c) => (await c.query(PURGE, [now])).rowCount ?? 0);
}

/** One "Connect your eBay account" notice per workspace, a day after sign-up, until eBay is connected. */
async function runNudge(tenantId: string, now: Date): Promise<number> {
  return withTenant(tenantId, async (c) => {
    // Overlapping runs queue here, so the second one sees the first one's notice and stops.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`nudge-connect-ebay:${tenantId}`]);
    if (!(await c.query(NUDGE_DUE, [tenantId, now])).rowCount) return 0;
    await createNotice({
      tenantId,
      type: 'system',
      source: 'ghostcart',
      title: 'Connect your eBay account',
      body: 'Connect eBay to see your listings, orders and profit here.',
      link: '/selling',
      groupKey: 'nudge-connect-ebay',
    });
    return 1;
  });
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
  try {
    result.purged = await runPurge(tenantId, now);
  } catch (err) {
    console.error('[notifications] retention failed:', (err as Error).message);
  }
  try {
    result.nudges = await runNudge(tenantId, now);
  } catch (err) {
    console.error('[notifications] nudge failed:', (err as Error).message);
  }
  return result;
}

export interface DeliverySummary extends DeliveryResult {
  tenants: number;
}

/** Every workspace with something to do. One workspace failing never stops the next. */
export async function runAllDeliveries(
  now: Date = new Date(),
  deps: { run?: (tenantId: string, now?: Date) => Promise<DeliveryResult> } = {},
): Promise<DeliverySummary> {
  const run = deps.run ?? runDelivery;
  const total: DeliverySummary = { tenants: 0, emails: 0, whatsapp: 0, nudges: 0, purged: 0 };

  let ids: string[];
  try {
    ids = (await db.query<{ tenant_id: string }>('SELECT tenant_id FROM notification_tenants_due()')).rows.map(
      (r) => r.tenant_id,
    );
  } catch (err) {
    console.error('[notifications] could not list workspaces to deliver to:', (err as Error).message);
    return total;
  }

  total.tenants = ids.length;
  for (const id of ids) {
    try {
      const r = await run(id, now);
      total.emails += r.emails;
      total.whatsapp += r.whatsapp;
      total.nudges += r.nudges;
      total.purged += r.purged;
    } catch (err) {
      console.error('[notifications] delivery failed for one workspace:', (err as Error).message);
    }
  }
  return total;
}
