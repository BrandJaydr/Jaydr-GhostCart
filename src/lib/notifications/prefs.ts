/** Per-user delivery preferences and the "get these outside GhostCart?" prompt state machine. */

import { withTenant } from '@/lib/db/index';
import type { ChannelMatrix, PromptState } from './types';
import type { Prefs } from './prompt';

export { nextPromptState, shouldShowPrompt } from './prompt';
export type { Prefs } from './prompt';

export const DEFAULT_PREFS: Prefs = {
  channels: {},
  emailEnabled: false,
  whatsappEnabled: false,
  whatsappNumber: null,
  whatsappOptedInAt: null,
  promptState: 'unasked',
  promptSnoozedUntil: null,
  promptDeclines: 0,
};

interface Row {
  channels: ChannelMatrix | null;
  email_enabled: boolean | null;
  whatsapp_enabled: boolean | null;
  whatsapp_number: string | null;
  whatsapp_opted_in_at: Date | string | null;
  prompt_state: PromptState | null;
  prompt_snoozed_until: Date | string | null;
  prompt_declines: number | null;
}

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

function fromRow(r: Row | undefined): Prefs {
  if (!r) return { ...DEFAULT_PREFS, channels: {} };
  return {
    channels: r.channels ?? {},
    emailEnabled: r.email_enabled ?? false,
    whatsappEnabled: r.whatsapp_enabled ?? false,
    whatsappNumber: r.whatsapp_number ?? null,
    whatsappOptedInAt: iso(r.whatsapp_opted_in_at),
    promptState: r.prompt_state ?? 'unasked',
    promptSnoozedUntil: iso(r.prompt_snoozed_until),
    promptDeclines: r.prompt_declines ?? 0,
  };
}

const SELECT = `SELECT channels, email_enabled, whatsapp_enabled, whatsapp_number, whatsapp_opted_in_at,
                       prompt_state, prompt_snoozed_until, prompt_declines
                  FROM notification_prefs WHERE user_id = $1`;

export async function getPrefs(tenantId: string, userId: string): Promise<Prefs> {
  const res = await withTenant(tenantId, (c) => c.query<Row>(SELECT, [userId]));
  return fromRow(res.rows[0]);
}

/** Merge `patch` over the stored values (channel matrices merge per type) and save. */
export async function savePrefs(tenantId: string, userId: string, patch: Partial<Prefs>): Promise<Prefs> {
  return withTenant(tenantId, async (c) => {
    // Two quick saves (two toggles flipped in a row) would each read the old row and the second
    // would undo the first. The lock makes the second wait and read the first one's result.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`notification-prefs:${userId}`]);
    const cur = fromRow((await c.query<Row>(SELECT, [userId])).rows[0]);
    const channels: ChannelMatrix = { ...cur.channels };
    for (const [type, overrides] of Object.entries(patch.channels ?? {})) {
      channels[type as keyof ChannelMatrix] = { ...channels[type as keyof ChannelMatrix], ...overrides };
    }
    const next: Prefs = { ...cur, ...patch, channels };
    await c.query(
      `INSERT INTO notification_prefs
         (user_id, tenant_id, channels, email_enabled, whatsapp_enabled, whatsapp_number,
          whatsapp_opted_in_at, prompt_state, prompt_snoozed_until, prompt_declines)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (user_id) DO UPDATE SET
         channels = EXCLUDED.channels,
         email_enabled = EXCLUDED.email_enabled,
         whatsapp_enabled = EXCLUDED.whatsapp_enabled,
         whatsapp_number = EXCLUDED.whatsapp_number,
         whatsapp_opted_in_at = EXCLUDED.whatsapp_opted_in_at,
         prompt_state = EXCLUDED.prompt_state,
         prompt_snoozed_until = EXCLUDED.prompt_snoozed_until,
         prompt_declines = EXCLUDED.prompt_declines`,
      [
        userId,
        tenantId,
        JSON.stringify(next.channels),
        next.emailEnabled,
        next.whatsappEnabled,
        next.whatsappNumber,
        next.whatsappOptedInAt,
        next.promptState,
        next.promptSnoozedUntil,
        next.promptDeclines,
      ],
    );
    return next;
  });
}


/** One "Send a test" per person per minute. Returns false when this person already sent one. */
export async function claimTestSlot(tenantId: string, userId: string, now: Date = new Date()): Promise<boolean> {
  const res = await withTenant(tenantId, (c) =>
    c.query(
      `INSERT INTO notification_prefs (user_id, tenant_id, last_test_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET last_test_at = EXCLUDED.last_test_at
        WHERE notification_prefs.last_test_at IS NULL
           OR notification_prefs.last_test_at < EXCLUDED.last_test_at - interval '60 seconds'
       RETURNING 1`,
      [userId, tenantId, now],
    ),
  );
  return (res.rowCount ?? 0) > 0;
}
