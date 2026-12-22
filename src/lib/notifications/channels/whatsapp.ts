/**
 * WhatsApp alerts (Meta WhatsApp Cloud API), sent as an approved message template:
 *   "{{1}} new in GhostCart: {{2}}. Open: {{3}}"
 * Only a count, one headline and a link go out: never message text or buyer details.
 * Alerts only go to people who turned them on and agreed to the consent line in Settings.
 */

import { getPrefs } from '../prefs';

export function whatsappConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_TEMPLATE);
}

const TITLE_MAX = 60;

/** WhatsApp rejects template parameters with line breaks, tabs or runs of spaces. */
function oneLine(s: string): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > TITLE_MAX ? `${flat.slice(0, TITLE_MAX - 1)}…` : flat;
}

export function buildTemplatePayload(to: string, count: number, firstTitle: string, url: string): object {
  return {
    messaging_product: 'whatsapp',
    to: to.replace(/\D/g, ''),
    type: 'template',
    template: {
      name: process.env.WHATSAPP_TEMPLATE,
      language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en_US' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: String(count) },
            { type: 'text', text: oneLine(firstTitle) },
            { type: 'text', text: url },
          ],
        },
      ],
    },
  };
}

const RETRY_DELAY_MS = 750;

/**
 * True when WhatsApp accepted the message. Retries once after a network error or a 5xx; a 4xx
 * (bad number, template not approved, not opted in on Meta's side) is final. Never throws.
 */
export async function sendWhatsApp(
  to: string,
  count: number,
  firstTitle: string,
  url: string,
  deps: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<boolean> {
  if (!whatsappConfigured()) return false;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const endpoint = `${process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v20.0'}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const body = JSON.stringify(buildTemplatePayload(to, count, firstTitle, url));

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return true;
      // Log the status and Meta's error code only: the message text can quote the phone number.
      const code = ((await res.json().catch(() => ({}))) as { error?: { code?: number } }).error?.code;
      console.error(`[notifications] WhatsApp refused the message: HTTP ${res.status}${code ? ` (code ${code})` : ''}`);
      if (res.status < 500) return false;
    } catch (err) {
      console.error('[notifications] WhatsApp request failed:', (err as Error).name);
    }
    if (attempt === 0) await sleep(RETRY_DELAY_MS);
  }
  return false;
}

/** "Send a test" in Settings: only to someone who already turned WhatsApp on and consented. */
export async function sendTestWhatsApp(tenantId: string, userId: string): Promise<boolean> {
  try {
    const prefs = await getPrefs(tenantId, userId);
    if (!prefs.whatsappEnabled || !prefs.whatsappOptedInAt || !prefs.whatsappNumber) return false;
    const base = process.env.NEXTAUTH_URL || 'http://localhost:3000';
    return await sendWhatsApp(prefs.whatsappNumber, 1, 'This is a test from GhostCart', `${base.replace(/\/+$/, '')}/settings`);
  } catch (err) {
    console.error('[notifications] test WhatsApp failed:', (err as Error).message);
    return false;
  }
}
