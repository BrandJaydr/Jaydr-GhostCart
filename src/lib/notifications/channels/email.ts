/**
 * Idle email digest. Only notice titles and links go in an email: never
 * notice bodies, buyer names or message text.
 */

import nodemailer from 'nodemailer';
import { withTenant } from '@/lib/db/index';

export function emailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.SMTP_HOST && env.EMAIL_FROM);
}

export interface DigestItem {
  title: string;
  link: string | null;
}
export interface EmailMessage {
  subject: string;
  text: string;
  html: string;
}

const TITLE_MAX = 120;
const LIST_MAX = 10;

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const cutTitle = (s: string) => (s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1)}…` : s);

/** Same-site paths only; anything else goes to the inbox. */
const safePath = (link: string | null) => (link && /^\/(?![/\\])/.test(link) ? link : '/notifications');

export function buildDigest(items: DigestItem[], baseUrl: string): EmailMessage {
  const base = baseUrl.replace(/\/+$/, '');
  const n = items.length;
  const subject = n === 1 ? '1 thing waiting in GhostCart' : `${n} things waiting in GhostCart`;
  const shown = items.slice(0, LIST_MAX).map((i) => ({ title: cutTitle(i.title), url: `${base}${safePath(i.link)}` }));
  const more = n - shown.length;
  const settings = `${base}/settings`;

  const text = [
    `${subject}.`,
    '',
    ...shown.map((i) => `- ${i.title}\n  ${i.url}`),
    ...(more > 0 ? [`- and ${more} more`] : []),
    '',
    `Open GhostCart: ${base}/notifications`,
    `Change what you get by email: ${settings}`,
  ].join('\n');

  const html = [
    `<p>${escapeHtml(subject)}.</p>`,
    '<ul>',
    ...shown.map((i) => `<li><a href="${escapeHtml(i.url)}">${escapeHtml(i.title)}</a></li>`),
    ...(more > 0 ? [`<li>and ${more} more</li>`] : []),
    '</ul>',
    `<p><a href="${escapeHtml(`${base}/notifications`)}">Open GhostCart</a></p>`,
    `<p style="color:#667;font-size:12px">You get this because you turned on email alerts. <a href="${escapeHtml(settings)}">Change what you get</a>.</p>`,
  ].join('\n');

  return { subject, text, html };
}

/** True when the SMTP server accepted the message. Never throws. */
export async function sendEmail(to: string, msg: EmailMessage): Promise<boolean> {
  if (!emailConfigured()) return false;
  try {
    const port = Number(process.env.SMTP_PORT) || 587;
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    await transport.sendMail({ from: process.env.EMAIL_FROM, to, ...msg });
    return true;
  } catch (err) {
    console.error('[notifications] email failed:', (err as Error).message);
    return false;
  }
}

/** "Send a test" in Settings: one sample line, to the account's own address. */
export async function sendTestEmail(tenantId: string, userId: string): Promise<boolean> {
  try {
    const email = await withTenant(tenantId, async (c) => {
      const r = await c.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId]);
      return r.rows[0]?.email ?? null;
    });
    if (!email) return false;
    const base = process.env.NEXTAUTH_URL || 'http://localhost:3000';
    return await sendEmail(email, buildDigest([{ title: 'This is a test from GhostCart', link: '/settings' }], base));
  } catch (err) {
    console.error('[notifications] test email failed:', (err as Error).message);
    return false;
  }
}
