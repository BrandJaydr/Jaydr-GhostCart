import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/api/response';
import { getAuthenticatedTenantId } from '@/lib/auth/tenant';
import { getAuthenticatedUserId } from '@/lib/auth/session-user';
import { emailConfigured, sendTestEmail } from '@/lib/notifications/channels/email';
import { pushConfigured, sendTestPush } from '@/lib/notifications/channels/push';
import { sendTestWhatsApp, whatsappConfigured } from '@/lib/notifications/channels/whatsapp';
import { claimTestSlot } from '@/lib/notifications/prefs';

const Body = z.object({ channel: z.enum(['browser', 'email', 'whatsapp']) });

interface Tester {
  configured: () => boolean;
  send: (tenantId: string, userId: string) => Promise<boolean>;
}

/** One entry per channel. */
const TESTERS: Partial<Record<z.infer<typeof Body>['channel'], Tester>> = {
  browser: { configured: () => pushConfigured(), send: (t, u) => sendTestPush(t, u) },
  email: { configured: () => emailConfigured(), send: (t, u) => sendTestEmail(t, u) },
  whatsapp: { configured: () => whatsappConfigured(), send: (t, u) => sendTestWhatsApp(t, u) },
};

/** POST /api/notifications/test — send a test through one channel to the caller only. */
export async function POST(req: NextRequest) {
  const tenantId = await getAuthenticatedTenantId();
  if (!tenantId) return apiError('Unauthorized', null, 401);
  const userId = await getAuthenticatedUserId();
  if (!userId) return apiError('Unauthorized', null, 401);

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return apiError('Unknown channel', null, 400);

  const tester = TESTERS[parsed.data.channel];
  if (!tester || !tester.configured()) return apiError('That channel isn’t set up on this server', null, 400);

  // One test a minute per person: each one costs the operator an email or a WhatsApp message.
  let claimed: boolean;
  try {
    claimed = await claimTestSlot(tenantId, userId);
  } catch (err) {
    console.error('[api/notifications/test] throttle error:', (err as Error).message);
    return apiError('Couldn’t send the test', null, 500);
  }
  if (!claimed) return apiError('Please wait a minute before sending another test', null, 429);

  const sent = await tester.send(tenantId, userId);
  return apiSuccess({ sent });
}
