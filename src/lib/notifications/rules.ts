/**
 * Timing rules for the notification center, kept pure so they can be tested
 * without a database (spec section 7).
 */

export const ACTIVE_WINDOW_MS = 120_000; // "active" = checked in while visible in the last 2 minutes
export const IDLE_MS = 600_000; // a notice must be this old, and the user this idle, before a digest
export const DIGEST_GAP_MS = 3_600_000; // at most one email / WhatsApp per user per hour
export const GROUP_WINDOW_MS = 86_400_000; // repeats within 24 h join one grouped notice
export const PUSH_REGROUP_MS = 900_000; // a grouped notice is not pushed again within 15 minutes

export function isActive(lastSeenAt: Date | null, now: Date): boolean {
  return lastSeenAt !== null && now.getTime() - lastSeenAt.getTime() < ACTIVE_WINDOW_MS;
}

export interface DigestInput {
  /** Created time of the oldest notice still waiting to be sent on this channel. */
  oldestUnsentAt: Date | null;
  lastSeenAt: Date | null;
  lastSentAt: Date | null;
  now: Date;
}

export function digestDue({ oldestUnsentAt, lastSeenAt, lastSentAt, now }: DigestInput): boolean {
  if (!oldestUnsentAt) return false;
  if (now.getTime() - oldestUnsentAt.getTime() < IDLE_MS) return false;
  if (lastSeenAt && now.getTime() - lastSeenAt.getTime() < IDLE_MS) return false;
  if (lastSentAt && now.getTime() - lastSentAt.getTime() < DIGEST_GAP_MS) return false;
  return true;
}

export function badgeText(unread: number): string {
  if (unread <= 0) return '';
  return unread > 9 ? '9+' : String(unread);
}
