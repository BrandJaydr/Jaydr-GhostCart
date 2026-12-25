import { beforeEach, describe, expect, it, vi } from 'vitest';

const deliver = vi.fn();
const sync = vi.fn();
vi.mock('@/lib/notifications/deliver', () => ({ runAllDeliveries: () => deliver() }));
vi.mock('@/lib/ebay/run-due', () => ({ runDueEbaySyncs: () => sync() }));

const { runTick } = await import('@/lib/cron/tick');

const D = { tenants: 1, emails: 1, whatsapp: 0, nudges: 0, purged: 0 };
const S = { due: 1, synced: 1, failed: 0, skipped: 0 };

beforeEach(() => {
  deliver.mockReset().mockResolvedValue(D);
  sync.mockReset().mockResolvedValue(S);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('runTick', () => {
  it('delivers first, then syncs', async () => {
    expect(await runTick()).toEqual({ delivery: D, ebay: S });
    expect(deliver.mock.invocationCallOrder[0]).toBeLessThan(sync.mock.invocationCallOrder[0]);
  });

  it('still does one half when the other fails', async () => {
    deliver.mockRejectedValueOnce(new Error('smtp'));
    expect(await runTick()).toEqual({ delivery: null, ebay: S });
    sync.mockRejectedValueOnce(new Error('db'));
    expect(await runTick()).toEqual({ delivery: D, ebay: null });
  });

  it('does nothing while a tick is already running here, then works again', async () => {
    let finish = (_: typeof S) => {};
    sync.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const first = runTick();
    expect(await runTick()).toEqual({ delivery: null, ebay: null });
    expect(deliver).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(sync).toHaveBeenCalled());
    finish(S);
    expect(await first).toEqual({ delivery: D, ebay: S });
    expect(await runTick()).toEqual({ delivery: D, ebay: S });
  });
});
