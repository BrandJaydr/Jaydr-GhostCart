import { beforeEach, describe, expect, it, vi } from 'vitest';

type Q = { sql: string; params: unknown[] };
const queries: Q[] = [];
let prefsRow: Record<string, unknown> | undefined;

vi.mock('@/lib/db/index', () => ({
  withTenant: vi.fn(async (_t: string, work: (c: unknown) => Promise<unknown>) =>
    work({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('FROM notification_prefs')) return { rowCount: prefsRow ? 1 : 0, rows: prefsRow ? [prefsRow] : [] };
        return { rowCount: 1, rows: [] };
      },
    })),
}));

const { getPrefs, savePrefs, nextPromptState, shouldShowPrompt } = await import('@/lib/notifications/prefs');

const NOW = new Date('2026-12-21T12:00:00.000Z');
const DAY = 86_400_000;

beforeEach(() => {
  queries.length = 0;
  prefsRow = undefined;
});

describe('nextPromptState', () => {
  it('snoozes the first "Not now" for 7 days', () => {
    const r = nextPromptState({ state: 'unasked', declines: 0 }, 'notnow', NOW);
    expect(r).toEqual({ state: 'snoozed', snoozedUntil: new Date(NOW.getTime() + 7 * DAY).toISOString(), declines: 1 });
  });
  it('stops asking after the second "Not now"', () => {
    const r = nextPromptState({ state: 'snoozed', declines: 1 }, 'notnow', NOW);
    expect(r).toEqual({ state: 'declined', snoozedUntil: null, declines: 2 });
  });
  it('is done once the user accepts', () => {
    expect(nextPromptState({ state: 'unasked', declines: 0 }, 'accepted', NOW)).toEqual({
      state: 'done',
      snoozedUntil: null,
      declines: 0,
    });
  });
});

describe('shouldShowPrompt', () => {
  const both = { browser: true, email: true };
  const unasked = { promptState: 'unasked' as const, promptSnoozedUntil: null };
  it('shows to a user who has not been asked', () => {
    expect(shouldShowPrompt(unasked, NOW, false, both)).toBe(true);
  });
  it('never shows after done or declined', () => {
    expect(shouldShowPrompt({ promptState: 'done', promptSnoozedUntil: null }, NOW, false, both)).toBe(false);
    expect(shouldShowPrompt({ promptState: 'declined', promptSnoozedUntil: null }, NOW, false, both)).toBe(false);
  });
  it('waits out a snooze', () => {
    const until = new Date(NOW.getTime() + DAY).toISOString();
    expect(shouldShowPrompt({ promptState: 'snoozed', promptSnoozedUntil: until }, NOW, false, both)).toBe(false);
    const past = new Date(NOW.getTime() - DAY).toISOString();
    expect(shouldShowPrompt({ promptState: 'snoozed', promptSnoozedUntil: past }, NOW, false, both)).toBe(true);
  });
  it('shows at most once per session', () => {
    expect(shouldShowPrompt(unasked, NOW, true, both)).toBe(false);
  });
  it('offers nothing when neither channel is available (blocked, unsupported or not set up)', () => {
    expect(shouldShowPrompt(unasked, NOW, false, { browser: false, email: false })).toBe(false);
  });
  it('still shows when only email is available', () => {
    expect(shouldShowPrompt(unasked, NOW, false, { browser: false, email: true })).toBe(true);
  });
});

describe('getPrefs / savePrefs', () => {
  it('takes a per-user lock before reading, so two quick saves cannot undo each other', async () => {
    prefsRow = { channels: {}, email_enabled: false, prompt_state: 'unasked', prompt_declines: 0 };
    await savePrefs('t', 'u', { emailEnabled: true });
    const lock = queries.findIndex((q) => q.sql.includes('pg_advisory_xact_lock'));
    const read = queries.findIndex((q) => q.sql.includes('FROM notification_prefs WHERE user_id'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(read).toBeGreaterThan(lock);
    expect(queries[lock].params).toEqual(['notification-prefs:u']);
  });
  it('returns defaults when the user has no row', async () => {
    const p = await getPrefs('t', 'u');
    expect(p).toMatchObject({
      channels: {},
      emailEnabled: false,
      whatsappEnabled: false,
      whatsappNumber: null,
      promptState: 'unasked',
      promptDeclines: 0,
    });
  });
  it('maps a stored row', async () => {
    prefsRow = {
      channels: { order: { email: false } },
      email_enabled: true,
      whatsapp_enabled: false,
      whatsapp_number: null,
      whatsapp_opted_in_at: null,
      prompt_state: 'snoozed',
      prompt_snoozed_until: new Date('2026-12-28T00:00:00.000Z'),
      prompt_declines: 1,
    };
    const p = await getPrefs('t', 'u');
    expect(p.emailEnabled).toBe(true);
    expect(p.channels).toEqual({ order: { email: false } });
    expect(p.promptSnoozedUntil).toBe('2026-12-28T00:00:00.000Z');
  });
  it('merges a patch over the stored values and upserts one row', async () => {
    prefsRow = { channels: { order: { email: false } }, email_enabled: false, prompt_state: 'unasked', prompt_declines: 0 };
    const saved = await savePrefs('t', 'u', { emailEnabled: true, channels: { price: { browser: true } } });
    expect(saved.emailEnabled).toBe(true);
    expect(saved.channels).toEqual({ order: { email: false }, price: { browser: true } });
    const upsert = queries.find((q) => q.sql.includes('INSERT INTO notification_prefs'))!;
    expect(upsert.sql).toContain('ON CONFLICT (user_id)');
  });
});
