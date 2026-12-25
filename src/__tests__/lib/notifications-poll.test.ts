import { describe, expect, it } from 'vitest';
import { arrivalToast, latestMark, newArrivals } from '@/lib/notifications/poll';
import type { Notice } from '@/lib/notifications/types';

const n = (id: string, updatedAt: string, over: Partial<Notice> = {}): Notice => ({
  id,
  type: 'order',
  severity: 'info',
  source: 'ebay',
  title: `Title ${id}`,
  body: null,
  link: null,
  groupKey: null,
  groupCount: 1,
  createdAt: updatedAt,
  updatedAt,
  readAt: null,
  dismissedAt: null,
  ...over,
});

describe('newArrivals', () => {
  const items = [n('c', '2026-12-21T12:03:00.000Z'), n('b', '2026-12-21T12:02:00.000Z'), n('a', '2026-12-21T12:01:00.000Z')];

  it('returns nothing on the first poll, which only sets the starting point', () => {
    expect(newArrivals(items, null)).toEqual([]);
  });
  it('returns only items newer than the mark, newest first', () => {
    expect(newArrivals(items, '2026-12-21T12:01:30.000Z').map((i) => i.id)).toEqual(['c', 'b']);
  });
  it('counts a regrouped notice (same id, newer update) as an arrival', () => {
    const regrouped = [n('a', '2026-12-21T12:09:00.000Z', { groupCount: 3 })];
    expect(newArrivals(regrouped, '2026-12-21T12:01:30.000Z').map((i) => i.id)).toEqual(['a']);
  });
  it('ignores notices that are already read', () => {
    const read = [n('x', '2026-12-21T12:09:00.000Z', { readAt: '2026-12-21T12:09:05.000Z' })];
    expect(newArrivals(read, '2026-12-21T12:01:30.000Z')).toEqual([]);
  });
});

describe('latestMark', () => {
  it('is the newest updatedAt, or null for an empty list', () => {
    expect(latestMark([n('a', '2026-12-21T12:01:00.000Z'), n('b', '2026-12-21T12:05:00.000Z')])).toBe('2026-12-21T12:05:00.000Z');
    expect(latestMark([])).toBeNull();
  });
});

describe('arrivalToast', () => {
  it('uses the notice itself for one arrival', () => {
    expect(arrivalToast([n('a', 't', { title: 'New eBay order', body: 'See Sales', link: '/selling' })])).toEqual({
      title: 'New eBay order',
      description: 'See Sales',
      link: '/selling',
    });
  });
  it('summarises several arrivals', () => {
    expect(arrivalToast([n('a', 't'), n('b', 't'), n('c', 't')]).title).toBe('3 new notifications');
  });
});
