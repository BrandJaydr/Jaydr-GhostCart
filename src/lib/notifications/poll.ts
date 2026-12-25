/** Pure helpers for the browser's 30-second check. */

import type { Notice } from './types';

/** The newest `updatedAt` in a poll result: the "already seen" mark for the next poll. */
export function latestMark(items: Notice[]): string | null {
  let mark: string | null = null;
  for (const i of items) if (mark === null || i.updatedAt > mark) mark = i.updatedAt;
  return mark;
}

/**
 * Unread notices that appeared or were regrouped since `seenUpdatedAt`, newest first.
 * The first poll after a page load has no mark, so it only sets the starting
 * point and never toasts old notices.
 */
export function newArrivals(items: Notice[], seenUpdatedAt: string | null): Notice[] {
  if (seenUpdatedAt === null) return [];
  return items
    .filter((i) => i.readAt === null && i.updatedAt > seenUpdatedAt)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export function arrivalToast(arrivals: Notice[]): { title: string; description?: string; link?: string } {
  if (arrivals.length === 1) {
    const a = arrivals[0]!;
    return { title: a.title, description: a.body ?? undefined, link: a.link ?? undefined };
  }
  return { title: `${arrivals.length} new notifications` };
}
