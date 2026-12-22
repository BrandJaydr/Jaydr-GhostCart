import { runDueEbaySyncs, type DueSummary } from '@/lib/ebay/run-due';
import { runAllDeliveries, type DeliverySummary } from '@/lib/notifications/deliver';

export interface TickSummary {
  delivery: DeliverySummary | null;
  ebay: DueSummary | null;
}

let running = false;

async function part<T>(name: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (err) {
    console.error(`[tick] ${name} failed:`, (err as Error).message);
    return null;
  }
}

/**
 * The regular background work, run by the worker's timer and the cron route.
 * Delivery goes first: a slow eBay read may be cut off by the host, and must not
 * hold up emails. Null means that part failed, or a tick was already running here.
 */
export async function runTick(): Promise<TickSummary> {
  if (running) return { delivery: null, ebay: null };
  running = true;
  try {
    const delivery = await part('notification delivery', () => runAllDeliveries());
    const ebay = await part('eBay sync', () => runDueEbaySyncs());
    return { delivery, ebay };
  } finally {
    running = false;
  }
}
