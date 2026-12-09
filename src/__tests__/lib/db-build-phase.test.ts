/**
 * #165 (Pass 1 finding 14): isBuild detection must only count the real
 * production build phase, not any NEXT_PHASE value (dev server sets
 * phase-development etc.). When not dev/build/CI, importing the db
 * module without DATABASE_URL must throw.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGINAL_ENV = { ...process.env };

async function importDbModule() {
  vi.resetModules();
  const mod = await import('@/lib/db/index');
  return mod;
}

async function importDbModuleExpectingSuccess() {
  // No query runs against the pool, so nothing to drain; ending it here
  // only trips the module's SIGTERM handler with a double-end error.
  return importDbModule();
}

beforeEach(() => {
  delete process.env.DATABASE_URL;
  delete process.env.CI;
  delete process.env.NEXT_PHASE;
  vi.stubEnv('NODE_ENV', 'test');
});

afterEach(() => {
  vi.unstubAllEnvs();
  process.env = { ...ORIGINAL_ENV };
  vi.resetModules();
});

describe('db build-phase detection (#165)', () => {
  it('throws for a dev-server phase without DATABASE_URL', async () => {
    process.env.NEXT_PHASE = 'phase-development';

    await expect(importDbModule()).rejects.toThrow(
      'DATABASE_URL environment variable is required',
    );
  });

  it('throws when NEXT_PHASE is set to any non-production-build value', async () => {
    process.env.NEXT_PHASE = 'phase-export';

    await expect(importDbModule()).rejects.toThrow(
      'DATABASE_URL environment variable is required',
    );
  });

  it('allows import during the production build phase without DATABASE_URL', async () => {
    process.env.NEXT_PHASE = 'phase-production-build';

    const mod = await importDbModuleExpectingSuccess();
    expect(mod.db).toBeDefined();
  });

  it('still allows import in CI without DATABASE_URL', async () => {
    process.env.CI = 'true';

    const mod = await importDbModuleExpectingSuccess();
    expect(mod.db).toBeDefined();
  });

  it('allows import with DATABASE_URL set', async () => {
    process.env.DATABASE_URL = 'postgresql://dummy:dummy@localhost:5432/dummy';

    const mod = await importDbModuleExpectingSuccess();
    expect(mod.db).toBeDefined();
  });
});
