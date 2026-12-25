/**
 * Delivery runner: the "you've been away" channels (email and WhatsApp), retention,
 * and the one-time Connect-eBay nudge.
 *
 * Runs from the worker and from /api/notifications/deliver, and may overlap
 * itself, so every send is claimed first with a single UPDATE: a second run
 * that races the first claims nothing.
 */

import { db, withTenant } from '@/lib/db/index';
import { createNotice } from './create';
import { buildDigest, emailConfigured, sendEmail as sendSmtp, type EmailMessage } from './channels/email';
import { sendWhatsApp as sendWa, whatsappConfigured } from './channels/whatsapp';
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

interface DigestUser {
  id: string;
  /** Email address, or the WhatsApp number, depending on the channel. */
  destination: string;
  last_seen_at: Date | string | null;
  channels: ChannelMatrix | null;
  last_sent_at: Date | string | null;
}

interface DigestItem {
  id: string;
  title: string;
  link: string | null;
  updated_at: Date | string;
}

const toDate = (v: Date | string | null | undefined) => (v ? new Date(v) : null);

/**
 * Email and WhatsApp share one rule: tell a user who has been away ten minutes about notices
 * ten minutes old, at most once an hour, claiming the rows first so overlapping runs send once.
 * What differs is where the flag lives (`sent`, `last`) and who is eligible.
 */
interface DigestChannel {
  channel: 'email' | 'whatsapp';
  /** notifications column that says "already sent on this channel". */
  sent: 'emailed_at' | 'whatsapp_at';
  /** notification_prefs column holding the time of the last send. */
  last: 'last_digest_at' | 'last_whatsapp_at';
  usersSql: string;
  send: (to: string, items: DigestItem[]) => Promise<boolean>;
  enabled: boolean;
}

const usersSql = (destination: string, last: string, eligible: string) => `
  SELECT u.id, ${destination} AS destination, u.last_seen_at, p.channels, p.${last} AS last_sent_at
    FROM users u JOIN notification_prefs p ON p.user_id = u.id
   WHERE u.tenant_id = $1 AND ${eligible}`;

const sqlFor = (c: Pick<DigestChannel, 'sent' | 'last'>) => ({
  oldest: `
    SELECT min(updated_at) AS oldest FROM notifications
     WHERE user_id = $1 AND read_at IS NULL AND dismissed_at IS NULL AND ${c.sent} IS NULL
       AND type = ANY($2::text[])`,
  // One message per user per hour: only the run that moves the "last" time gets to send.
  claimHour: `
    UPDATE notification_prefs SET ${c.last} = $2
     WHERE user_id = $1 AND (${c.last} IS NULL OR ${c.last} < $2::timestamptz - interval '60 minutes')
    RETURNING 1`,
  claimRows: `
    UPDATE notifications SET ${c.sent} = $2
     WHERE id IN (
       SELECT id FROM notifications
        WHERE user_id = $1 AND read_at IS NULL AND dismissed_at IS NULL AND ${c.sent} IS NULL
          AND updated_at < $2::timestamptz - interval '10 minutes' AND type = ANY($3::text[])
        ORDER BY updated_at LIMIT 50 FOR UPDATE SKIP LOCKED)
    RETURNING id, title, link, updated_at`,
  restoreHour: `UPDATE notification_prefs SET ${c.last} = $2 WHERE user_id = $1`,
  unclaim: `UPDATE notifications SET ${c.sent} = NULL WHERE id = ANY($1::uuid[])`,
});

async function digestOneUser(tenantId: string, ch: DigestChannel, u: DigestUser, now: Date): Promise<boolean> {
  const types = NOTICE_TYPES.filter((t) => channelOn(u.channels ?? {}, t, ch.channel));
  if (types.length === 0) return false;
  const previous = toDate(u.last_sent_at);
  const q = sqlFor(ch);

  const claimed = await withTenant(tenantId, async (c) => {
    const oldest = (await c.query<{ oldest: Date | string | null }>(q.oldest, [u.id, types])).rows[0]?.oldest;
    const due = digestDue({
      oldestUnsentAt: toDate(oldest),
      lastSeenAt: toDate(u.last_seen_at),
      lastSentAt: previous,
      now,
    });
    if (!due) return null;
    if (!(await c.query(q.claimHour, [u.id, now])).rowCount) return null; // another run got there first
    const rows = await c.query<DigestItem>(q.claimRows, [u.id, now, types]);
    if (!rows.rowCount) {
      await c.query(q.restoreHour, [u.id, previous]); // nothing old enough yet: keep the hour free
      return null;
    }
    // Newest first: the headline a person sees is the latest thing that happened.
    return [...rows.rows].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
  });
  if (!claimed) return false;

  let sent = false;
  try {
    sent = await ch.send(u.destination, claimed);
  } catch (err) {
    console.error(`[notifications] ${ch.channel} send threw:`, (err as Error).message);
  }
  if (!sent) {
    await withTenant(tenantId, async (c) => {
      await c.query(q.unclaim, [claimed.map((r) => r.id)]);
      await c.query(q.restoreHour, [u.id, previous]);
    });
    return false;
  }
  return true;
}

async function runDigest(tenantId: string, ch: DigestChannel, now: Date): Promise<number> {
  if (!ch.enabled) return 0;
  const users = await withTenant(tenantId, async (c) => (await c.query<DigestUser>(ch.usersSql, [tenantId])).rows);
  let sent = 0;
  for (const u of users) {
    try {
      if (await digestOneUser(tenantId, ch, u, now)) sent++;
    } catch (err) {
      console.error(`[notifications] ${ch.channel} delivery failed for a user:`, (err as Error).message);
    }
  }
  return sent;
}

function emailChannel(deps: DeliveryDeps): DigestChannel {
  const send = deps.sendEmail ?? sendSmtp;
  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';
  return {
    channel: 'email',
    sent: 'emailed_at',
    last: 'last_digest_at',
    usersSql: usersSql('u.email', 'last_digest_at', 'p.email_enabled = true'),
    send: (to, items) => send(to, buildDigest(items, baseUrl)),
    enabled: Boolean(deps.sendEmail) || emailConfigured(),
  };
}

function whatsappChannel(deps: DeliveryDeps): DigestChannel {
  const send = deps.sendWhatsApp ?? ((to, n, title, url) => sendWa(to, n, title, url));
  const baseUrl = (process.env.NEXTAUTH_URL || 'http://localhost:3000').replace(/\/+$/, '');
  return {
    channel: 'whatsapp',
    sent: 'whatsapp_at',
    last: 'last_whatsapp_at',
    // Consent is part of eligibility: on, a number, and the time they agreed.
    usersSql: usersSql(
      'p.whatsapp_number',
      'last_whatsapp_at',
      'p.whatsapp_enabled = true AND p.whatsapp_opted_in_at IS NOT NULL AND p.whatsapp_number IS NOT NULL',
    ),
    send: (to, items) => send(to, items.length, items[0].title, `${baseUrl}/notifications`),
    enabled: Boolean(deps.sendWhatsApp) || whatsappConfigured(),
  };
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
    result.emails = await runDigest(tenantId, emailChannel(deps), now);
  } catch (err) {
    console.error('[notifications] email delivery failed:', (err as Error).message);
  }
  try {
    result.whatsapp = await runDigest(tenantId, whatsappChannel(deps), now);
  } catch (err) {
    console.error('[notifications] WhatsApp delivery failed:', (err as Error).message);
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
