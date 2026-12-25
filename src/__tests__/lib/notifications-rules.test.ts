import { describe, expect, it } from 'vitest';
import { badgeText, digestDue, isActive } from '@/lib/notifications/rules';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MIN = 60_000;

describe('isActive', () => {
  it('is active within 2 minutes of the last visible check', () => {
    expect(isActive(ago(119_000), NOW)).toBe(true);
  });
  it('is not active after 2 minutes', () => {
    expect(isActive(ago(121_000), NOW)).toBe(false);
  });
  it('is not active when never seen', () => {
    expect(isActive(null, NOW)).toBe(false);
  });
});

describe('digestDue', () => {
  const base = { oldestUnsentAt: ago(11 * MIN), lastSeenAt: ago(30 * MIN), lastSentAt: null as Date | null, now: NOW };
  it('is due for a 10+ minute old notice when the user is idle', () => {
    expect(digestDue({ ...base, oldestUnsentAt: ago(10 * MIN) })).toBe(true);
  });
  it('waits until the notice is 10 minutes old', () => {
    expect(digestDue({ ...base, oldestUnsentAt: ago(9 * MIN) })).toBe(false);
  });
  it('waits while the user was active within 10 minutes', () => {
    expect(digestDue({ ...base, lastSeenAt: ago(5 * MIN) })).toBe(false);
  });
  it('treats a user who was never seen as idle', () => {
    expect(digestDue({ ...base, lastSeenAt: null })).toBe(true);
  });
  it('allows at most one digest per hour', () => {
    expect(digestDue({ ...base, lastSentAt: ago(59 * MIN) })).toBe(false);
    expect(digestDue({ ...base, lastSentAt: ago(61 * MIN) })).toBe(true);
  });
  it('is not due with nothing waiting', () => {
    expect(digestDue({ ...base, oldestUnsentAt: null })).toBe(false);
  });
});

describe('badgeText', () => {
  it('shows nothing for zero, the number to 9, then 9+', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(3)).toBe('3');
    expect(badgeText(9)).toBe('9');
    expect(badgeText(10)).toBe('9+');
  });
});
