/**
 * Pure preference types and the delivery-prompt state machine. No database
 * imports, so browser code can use it.
 */

import type { ChannelMatrix, PromptState } from './types';

export interface Prefs {
  channels: ChannelMatrix;
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  whatsappNumber: string | null;
  whatsappOptedInAt: string | null;
  promptState: PromptState;
  promptSnoozedUntil: string | null;
  promptDeclines: number;
}

const SNOOZE_MS = 7 * 86_400_000;

/** "Not now" snoozes 7 days; the second one stops the prompt for good. Accepting ends it. */
export function nextPromptState(
  cur: { state: PromptState; declines: number },
  action: 'notnow' | 'accepted',
  now: Date,
): { state: PromptState; snoozedUntil: string | null; declines: number } {
  if (action === 'accepted') return { state: 'done', snoozedUntil: null, declines: cur.declines };
  const declines = cur.declines + 1;
  if (declines >= 2) return { state: 'declined', snoozedUntil: null, declines };
  return { state: 'snoozed', snoozedUntil: new Date(now.getTime() + SNOOZE_MS).toISOString(), declines };
}

/**
 * Whether to show the delivery prompt toast. `available` says which of the two
 * choices could actually be offered right now (browser: configured, supported
 * and not blocked; email: configured): with neither, there is nothing to ask.
 */
export function shouldShowPrompt(
  p: Pick<Prefs, 'promptState' | 'promptSnoozedUntil'>,
  now: Date,
  shownThisSession: boolean,
  available: { browser: boolean; email: boolean },
): boolean {
  if (shownThisSession) return false;
  if (!available.browser && !available.email) return false;
  if (p.promptState === 'done' || p.promptState === 'declined') return false;
  if (p.promptState === 'snoozed') {
    return p.promptSnoozedUntil !== null && new Date(p.promptSnoozedUntil).getTime() <= now.getTime();
  }
  return true;
}
