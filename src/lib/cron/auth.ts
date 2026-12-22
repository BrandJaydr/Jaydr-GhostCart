import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Checks `Authorization: Bearer $CRON_SECRET`, taking the same time whatever the token is. */
export function checkCronAuth(req: NextRequest): 'ok' | 'unset' | 'denied' {
  const secret = process.env.CRON_SECRET;
  if (!secret) return 'unset';
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '');
  if (!m) return 'denied';
  return timingSafeEqual(digest(m[1]), digest(secret)) ? 'ok' : 'denied';
}
