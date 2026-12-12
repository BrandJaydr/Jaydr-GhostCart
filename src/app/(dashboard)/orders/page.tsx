'use client';

import { useCallback, useEffect, useState } from 'react';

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

function formatDate(value: string | null): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

export default function OrdersPage() {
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

  return (
    <main aria-label="eBay paid orders" className="p-6">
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
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-4 font-medium">Order</th>
                <th className="py-2 pr-4 font-medium">Item</th>
                <th className="py-2 pr-4 font-medium">Qty</th>
                <th className="py-2 pr-4 font-medium">Total</th>
                <th className="py-2 pr-4 font-medium">Paid</th>
                <th className="py-2 font-medium">Ship by</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.orderId} className="border-b last:border-0">
                  <td className="py-2 pr-4">{order.orderId}</td>
                  <td className="py-2 pr-4">
                    {order.lineItems?.length
                      ? order.lineItems
                          .map((item) => `${item.title ?? item.sku ?? '—'} ×${item.quantity}`)
                          .join('; ')
                      : (order.itemTitle ?? order.itemSku ?? '—')}
                  </td>
                  <td className="py-2 pr-4">{order.quantity}</td>
                  <td className="py-2 pr-4">
                    {order.totalValue
                      ? `${order.totalValue}${order.currency ? ` ${order.currency}` : ''}`
                      : '—'}
                  </td>
                  {/* Paid date only — never fall back to placedAt, which is the order-creation date, not the payment date. */}
                  <td className="py-2 pr-4">{formatDate(order.paidAt)}</td>
                  <td className="py-2">{formatDate(order.shipByAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
