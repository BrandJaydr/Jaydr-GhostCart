import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// #159: importing src/lib/db must never throw when DATABASE_URL is unset,
// in any environment (the old guard only exempted dev and build). The real
// pg Pool is mocked so the test never opens a connection.
const { mockPoolCtor } = vi.hoisted(() => ({
  mockPoolCtor: vi.fn(),
}));

vi.mock('pg', () => ({
  default: {
    Pool: class MockPool {
      query = vi.fn();
      connect = vi.fn();
      async end(): Promise<void> {
        return undefined;
      }
      on = vi.fn();

      constructor(options: unknown) {
        mockPoolCtor(options);
      }
    },
  },
}));

describe('src/lib/db — lazy initialization (#159)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    mockPoolCtor.mockClear();
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.CI;
    delete process.env.NEXT_PHASE;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('imports cleanly with DATABASE_URL unset (no dev/build exemption) and creates no pool', async () => {
    const { db } = await import('@/lib/db/index');

    expect(db).toBeDefined();
    expect(mockPoolCtor).not.toHaveBeenCalled();
  });

  it('raises a clear configuration error on first use when DATABASE_URL is unset', async () => {
    const { db, withTenant } = await import('@/lib/db/index');

    expect(() => db.query('SELECT 1')).toThrow(/DATABASE_URL/);
    expect(() => db.connect()).toThrow(/DATABASE_URL/);
    await expect(withTenant('tenant-1', async () => undefined)).rejects.toThrow(
      /DATABASE_URL/,
    );
    expect(mockPoolCtor).not.toHaveBeenCalled();
  });

  it('constructs the pool once, on first use, when DATABASE_URL is set', async () => {
    process.env.DATABASE_URL = 'postgresql://localhost:5432/ghostcart';
    const { db } = await import('@/lib/db/index');

    expect(mockPoolCtor).not.toHaveBeenCalled();

    expect(typeof db.query).toBe('function');
    expect(mockPoolCtor).toHaveBeenCalledTimes(1);
    expect(mockPoolCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionString: 'postgresql://localhost:5432/ghostcart',
      }),
    );

    expect(typeof db.connect).toBe('function');
    expect(typeof db.end).toBe('function');
    expect(mockPoolCtor).toHaveBeenCalledTimes(1);
  });
});
