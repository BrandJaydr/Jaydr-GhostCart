'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { OrderCard } from '@/components/orders/OrderCard';
import { countNeedsAttention, sortOrdersForCards, sumOrderTotals } from '@/lib/ebay/order-cards';

interface StoredLineItem {
  title: string | null;
  sku: string | null;
  quantity: number;
}

interface StoredOrder {
  orderId: string;
  fulfillmentStatus: string | null;
  paymentStatus: string | null;
  itemTitle: string | null;
  itemSku: string | null;
  lineItems: StoredLineItem[];
  quantity: number;
  totalValue: string | null;
  currency: string | null;
  placedAt: string | null;
  paidAt: string | null;
  shipByAt: string | null;
}

interface OrdersResponse {
  status: string;
  data?: { orders: StoredOrder[] };
  error?: string;
}

interface SyncResponse {
  status: string;
  data?: { fetched: number; upserted: number; skipped: number };
  error?: string;
}

export default function OrdersPage() {
  const [now] = useState(() => new Date());
  const [orders, setOrders] = useState<StoredOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ebay/orders');
      const payload = (await res.json()) as OrdersResponse;
      if (!res.ok || payload.status !== 'success') {
        throw new Error(payload.error ?? 'Could not load orders.');
      }
      setOrders(payload.data?.orders ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load orders.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    setError(null);
    setSummary(null);
    try {
      const res = await fetch('/api/ebay/orders', { method: 'POST' });
      const payload = (await res.json()) as SyncResponse;
      if (!res.ok || payload.status !== 'success') {
        throw new Error(payload.error ?? 'Sync failed.');
      }
      const data = payload.data;
      setSummary(
        data
          ? `Synced: ${data.upserted} paid order(s) stored (${data.fetched} fetched, ${data.skipped} skipped).`
          : 'Sync complete.',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  }, [load]);

  const sortedOrders = useMemo(() => sortOrdersForCards(orders, now), [orders, now]);
  const totals = useMemo(() => sumOrderTotals(orders), [orders]);
  const needsAttention = useMemo(() => countNeedsAttention(orders, now), [orders, now]);

  return (
    <main aria-label="eBay paid orders" className="p-4 sm:p-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">eBay paid orders</h1>
        <button
          type="button"
          onClick={() => void syncNow()}
          disabled={syncing}
          className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {syncing ? 'Syncing…' : 'Sync now'}
        </button>
      </div>

      {summary ? <p className="mt-3 text-sm text-green-700">{summary}</p> : null}
      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

      {loading ? (
        <p className="mt-6 text-sm text-muted-foreground">Loading orders…</p>
      ) : orders.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">
          No paid orders yet. Connect eBay, then press “Sync now”.
        </p>
      ) : (
        <>
          <div
            aria-label="Paid orders summary"
            className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-surface px-4 py-3 text-sm"
          >
            <span>
              <strong>{orders.length}</strong> paid order{orders.length === 1 ? '' : 's'}
            </span>
            {totals.byCurrency.length > 0 ? (
              <span>
                Total: <strong>{totals.byCurrency.join(' · ')}</strong>
              </span>
            ) : null}
            {totals.missingCurrencyCount > 0 ? (
              <span>
                {totals.missingCurrencyCount} order{totals.missingCurrencyCount === 1 ? '' : 's'} without
                a currency (not totalled)
              </span>
            ) : null}
            {needsAttention > 0 ? (
              <span className="font-medium text-red-600">
                {needsAttention} need{needsAttention === 1 ? 's' : ''} shipping attention
              </span>
            ) : null}
          </div>

          {/* Graphical order cards, mobile-first: one column on phones,
              widening to 2 then 3 columns. Soonest ship-by first. */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {sortedOrders.map((order) => (
              <OrderCard key={order.orderId} order={order} now={now} />
            ))}
          </div>
        </>
      )}
    </main>
  );
}
