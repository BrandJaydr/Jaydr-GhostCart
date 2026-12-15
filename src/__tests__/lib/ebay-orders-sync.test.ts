import { describe, expect, it } from 'vitest';
import { syncPaidOrders, type PaidOrdersPage } from '@/lib/ebay/orders-sync';
import type { EBayPaidOrderRecord } from '@/lib/adapters/ebay/orders';

/**
 * GC-206 slice 1 (#180) acceptance: "Second sync run adds no duplicate."
 * The fake store below keys rows by (tenant, order id) exactly like the
 * ebay_orders UNIQUE constraint in migration 0018.
 */

function rawOrder(id: string, overrides: Record<string, unknown> = {}) {
  return {
    orderId: id,
    // Real shape: PAID is the payment status; fulfillment is NOT_STARTED etc.
    orderFulfillmentStatus: 'NOT_STARTED',
    orderPaymentStatus: 'PAID',
    paymentSummary: {
      payments: [{ paymentStatus: 'PAID', paymentDate: '2026-12-11T01:00:00.000Z' }],
    },
    creationDate: '2026-12-11T00:00:00.000Z',
    totalCost: { value: '9.99', currency: 'USD' },
    lineItems: [{ title: 'Widget', quantity: 1 }],
    ...overrides,
  };
}

function makeStore() {
  const rows = new Map<string, EBayPaidOrderRecord>();
  return {
    rows,
    upsert: async (record: EBayPaidOrderRecord) => {
      rows.set(`tenant-1:${record.ebayOrderId}`, record);
    },
  };
}

describe('syncPaidOrders (#180)', () => {
  it('pages through all paid orders and upserts each one', async () => {
    const store = makeStore();
    const pages = new Map<number, PaidOrdersPage>([
      [0, { orders: [rawOrder('o1'), rawOrder('o2')], total: 3 }],
      [2, { orders: [rawOrder('o3')], total: 3 }],
    ]);

    const summary = await syncPaidOrders({
      pageSize: 2,
      fetchPage: async (offset) => pages.get(offset) ?? { orders: [], total: 3 },
      upsert: store.upsert,
    });

    expect(summary).toEqual({ fetched: 3, upserted: 3, skipped: 0 });
    expect(store.rows.size).toBe(3);
  });

  it('adds no duplicates on a second run', async () => {
    const store = makeStore();
    const orders = [rawOrder('o1'), rawOrder('o2')];

    const deps = {
      fetchPage: async () => ({ orders, total: orders.length }),
      upsert: store.upsert,
    };

    const first = await syncPaidOrders(deps);
    const second = await syncPaidOrders(deps);

    expect(first.upserted).toBe(2);
    expect(second.upserted).toBe(2);
    expect(store.rows.size).toBe(2);
  });

  it('stops on an empty page even when total claims more', async () => {
    const store = makeStore();
    let calls = 0;

    const summary = await syncPaidOrders({
      pageSize: 1,
      fetchPage: async () => {
        calls += 1;
        return calls === 1
          ? { orders: [rawOrder('o1')], total: 99 }
          : { orders: [], total: 99 };
      },
      upsert: store.upsert,
    });

    expect(summary.fetched).toBe(1);
    expect(calls).toBe(2);
  });

  it('skips orders without an order id instead of storing them', async () => {
    const store = makeStore();

    const summary = await syncPaidOrders({
      fetchPage: async () => ({
        orders: [rawOrder('o1'), { orderPaymentStatus: 'PAID' }],
        total: 2,
      }),
      upsert: store.upsert,
    });

    expect(summary).toEqual({ fetched: 2, upserted: 1, skipped: 1 });
    expect(store.rows.size).toBe(1);
  });

  it('keeps only orderPaymentStatus PAID, including fulfilled paid orders', async () => {
    const store = makeStore();

    const summary = await syncPaidOrders({
      fetchPage: async () => ({
        orders: [
          rawOrder('o1'),
          rawOrder('o2', { orderFulfillmentStatus: 'FULFILLED' }),
          rawOrder('o3', { orderPaymentStatus: 'PENDING' }),
          rawOrder('o4', { orderPaymentStatus: undefined }),
        ],
        total: 4,
      }),
      upsert: store.upsert,
    });

    expect(summary).toEqual({ fetched: 4, upserted: 2, skipped: 2 });
    expect([...store.rows.keys()].sort()).toEqual(['tenant-1:o1', 'tenant-1:o2']);
  });
});
