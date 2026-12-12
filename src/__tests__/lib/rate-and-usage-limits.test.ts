/**
 * #164 (Pass 1 findings 9 and 11):
 * - checkRateLimit must report a resetAt in the future, not the window start.
 * - Usage limits must fail closed on DB errors, and incrementUsage must
 *   surface failures instead of swallowing them.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  dbQuery: vi.fn(),
  exec: vi.fn(),
}));

vi.mock('@/lib/db/index', () => ({
  db: { query: mocks.dbQuery },
}));

vi.mock('@/lib/queue/index', () => ({
  redis: {
    pipeline: () => ({
      zremrangebyscore: vi.fn(),
      zcard: vi.fn(),
      zadd: vi.fn(),
      expire: vi.fn(),
      exec: mocks.exec,
    }),
  },
}));

import { checkRateLimit } from '@/lib/rate-limiter';
import { checkUsageLimit, incrementUsage } from '@/lib/usage-limits';

describe('#164 rate limiter resetAt (finding 9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports resetAt one window in the future, never in the past', async () => {
    mocks.exec.mockResolvedValue([
      [null, 'OK'],
      [null, 2],
      [null, 'OK'],
      [null, 1],
    ]);

    const result = await checkRateLimit('ratelimit:tenant:api', 10, 60);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(8);
    expect(result.resetAt.toISOString()).toBe('2026-12-09T10:01:00.000Z');
    expect(result.resetAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('#164 usage limits fail closed (finding 11)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checkUsageLimit denies with zero remaining when the DB query fails', async () => {
    mocks.dbQuery.mockRejectedValueOnce(new Error('db down'));

    const result = await checkUsageLimit('tenant-1', 'ai_calls_per_day');

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.resetAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('incrementUsage propagates DB failures instead of swallowing them', async () => {
    mocks.dbQuery.mockRejectedValueOnce(new Error('db down'));

    await expect(incrementUsage('tenant-1', 'ai_calls_per_day')).rejects.toThrow('db down');
  });
});
