import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getAuthenticatedUserId } from '@/lib/auth/session-user';
import { emailConfigured } from '@/lib/notifications/channels/email';
import { pushConfigured } from '@/lib/notifications/channels/push';
import { whatsappConfigured } from '@/lib/notifications/channels/whatsapp';
import { getPrefs, nextPromptState, savePrefs, type Prefs } from '@/lib/notifications/prefs';
import { NOTICE_TYPES, type ChannelMatrix } from '@/lib/notifications/types';

const channelFlags = z
  .object({ inapp: z.boolean(), browser: z.boolean(), email: z.boolean(), whatsapp: z.boolean() })
  .partial()
  .strict();
const Body = z
  .object({
    channels: z.object(Object.fromEntries(NOTICE_TYPES.map((t) => [t, channelFlags.optional()]))).strict().partial(),
    emailEnabled: z.boolean(),
    whatsappEnabled: z.boolean(),
    whatsappConsent: z.boolean(),
    whatsappNumber: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Use international format, like +14155550123').nullable(),
    promptAction: z.enum(['notnow', 'accepted']),
  })
  .partial();

function available() {
  return { browser: pushConfigured(), email: emailConfigured(), whatsapp: whatsappConfigured() };
}

async function who() {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return null;
  const userId = await getAuthenticatedUserId();
  return userId ? { tenantId, userId } : null;
}

/** GET /api/notifications/prefs — the caller's delivery preferences and which channels are set up. */
export async function GET() {
  const me = await who();
  if (!me) return apiError('Unauthorized', null, 401);
  try {
    const prefs = await getPrefs(me.tenantId, me.userId);
    return apiSuccess({
      prefs,
      available: available(),
      ...(pushConfigured() ? { vapidPublicKey: process.env.WEB_PUSH_PUBLIC_KEY } : {}),
    });
  } catch (err) {
    console.error('[api/notifications/prefs] GET error:', (err as Error).message);
    return apiError('Couldn’t load notification settings', null, 500);
  }
}

/** PUT /api/notifications/prefs — partial update. The prompt state is only ever advanced by the server. */
export async function PUT(req: NextRequest) {
  const me = await who();
  if (!me) return apiError('Unauthorized', null, 401);

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return apiError('Please check the highlighted settings', parsed.error.flatten().fieldErrors, 400);
  const b = parsed.data;

  try {
    const cur = await getPrefs(me.tenantId, me.userId);
    const patch: Partial<Prefs> = {};
    if (b.channels) patch.channels = b.channels as ChannelMatrix;
    if (b.emailEnabled !== undefined) patch.emailEnabled = b.emailEnabled;
    if (b.whatsappNumber !== undefined) patch.whatsappNumber = b.whatsappNumber;

    if (b.whatsappEnabled === true) {
      if (!whatsappConfigured()) return apiError('WhatsApp alerts aren’t set up for this workspace', null, 400);
      if (b.whatsappConsent !== true) {
        return apiError('Please agree to receive WhatsApp alerts first', { whatsappConsent: ['Required'] }, 400);
      }
      if (!(b.whatsappNumber ?? cur.whatsappNumber)) {
        return apiError('Add your WhatsApp number first', { whatsappNumber: ['Required'] }, 400);
      }
      patch.whatsappEnabled = true;
      patch.whatsappOptedInAt = new Date().toISOString();
    } else if (b.whatsappEnabled === false) {
      patch.whatsappEnabled = false;
      patch.whatsappOptedInAt = null;
    }

    if (b.promptAction) {
      const next = nextPromptState({ state: cur.promptState, declines: cur.promptDeclines }, b.promptAction, new Date());
      patch.promptState = next.state;
      patch.promptSnoozedUntil = next.snoozedUntil;
      patch.promptDeclines = next.declines;
    }

    const prefs = await savePrefs(me.tenantId, me.userId, patch);
    return apiSuccess({ prefs, available: available() });
  } catch (err) {
    console.error('[api/notifications/prefs] PUT error:', (err as Error).message);
    return apiError('Couldn’t save notification settings', null, 500);
  }
}
