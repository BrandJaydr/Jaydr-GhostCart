import Link from 'next/link';
import { Info } from 'lucide-react';
import { formatMoney, formatRelative } from '@/lib/format';
import { SALES_RANGES, type SalesReport, type SaleRow } from '@/lib/ebay/sales';

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="widget">
      <span className="text-sm text-muted-foreground">{label}</span>
      <p
        className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl ${
          tone === 'good' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'bad' ? 'text-red-600 dark:text-red-400' : ''
        }`}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ProfitCell({ r }: { r: SaleRow }) {
  const p = r.profit;
  if (p.outcome === 'cancelled') return <span className="pill">Cancelled</span>;
  if (p.outcome === 'refunded') return <span className="pill">Refunded</span>;
  if (p.profitCents === null) {
    return (
      <span className="text-xs text-muted-foreground" title="GhostCart doesn't know what this item cost you yet">
        Cost unknown
      </span>
    );
  }
  const good = p.profitCents >= 0;
  return (
    <span className={`text-sm font-semibold tabular-nums ${good ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
      {good ? '+' : '−'}
      {formatMoney(Math.abs(p.profitCents), r.currency)}
      <span className="sr-only"> profit</span>
    </span>
  );
}

export function SalesPanel({ report }: { report: SalesReport }) {
  const { totals: t, rows, days } = report;
  const profitTone = t.profitCents > 0 ? 'good' : t.profitCents < 0 ? 'bad' : undefined;

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Profit" value={formatMoney(t.profitCents, t.currency)} hint={`last ${days} days`} tone={profitTone} />
        <Stat label="Sales" value={formatMoney(t.revenueCents, t.currency)} hint="items + shipping, after refunds" />
        <Stat label="eBay fees" value={formatMoney(t.feeCents, t.currency)} />
        <Stat label="Orders" value={String(t.orders)} hint={t.refundedOrders ? `${t.refundedOrders} refunded` : undefined} />
      </div>

      {t.unknownCostOrders > 0 && (
        <div role="note" className="island flex items-start gap-3 p-4 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <p>
            <span className="font-semibold">
              {t.unknownCostOrders} {t.unknownCostOrders === 1 ? 'order has' : 'orders have'} no supplier cost yet,
            </span>{' '}
            so {t.unknownCostOrders === 1 ? 'it isn’t' : 'they aren’t'} in the profit figure. Cost comes from the
            GhostCart product behind a listing. Listings made outside GhostCart, or with a SKU that doesn’t match a
            draft, can’t be priced. Postage you pay a carrier isn’t included either.
          </p>
        </div>
      )}
      {t.otherCurrencyOrders > 0 && (
        <p className="px-1 text-xs text-muted-foreground">
          {t.otherCurrencyOrders} order{t.otherCurrencyOrders === 1 ? '' : 's'} in another currency {t.otherCurrencyOrders === 1 ? 'is' : 'are'} left out of these totals.
        </p>
      )}

      <div className="island overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
          <h2 className="px-1 text-sm font-semibold">Orders</h2>
          <nav aria-label="Date range" className="flex items-center gap-1 text-xs text-muted-foreground">
            {SALES_RANGES.map((d) => (
              <Link
                key={d}
                href={`/selling?status=sales&days=${d}`}
                aria-current={d === days ? 'true' : undefined}
                className={`rounded-lg px-2.5 py-2 ${d === days ? 'bg-island-muted font-semibold text-foreground' : 'hover:text-foreground'}`}
              >
                {d} days
              </Link>
            ))}
          </nav>
        </div>

        {rows.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-semibold">No orders in the last {days} days</h3>
            <p className="mt-1 text-sm text-muted-foreground">Orders appear here after you sync, once something sells.</p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.orderId} className="flex items-center gap-3 px-3 py-3 sm:gap-4 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    {r.titles[0] ?? 'Order'}
                    {r.titles.length > 1 && <span className="font-normal text-muted-foreground"> + {r.titles.length - 1} more</span>}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {formatRelative(r.orderedAt)}
                    {r.buyerCountry && ` · ${r.buyerCountry}`}
                    {r.itemCount > 1 && ` · ${r.itemCount} items`}
                    {r.profit.outcome === 'counted' && <> · fees {formatMoney(r.profit.feeCents, r.currency)}
                    {r.profit.costCents !== null && <> · cost {formatMoney(r.profit.costCents, r.currency)}</>}</>}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                  <ProfitCell r={r} />
                  <span className="text-xs tabular-nums text-muted-foreground">{formatMoney(r.profit.revenueCents, r.currency)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {report.truncated && <p className="px-1 text-xs text-muted-foreground">Showing totals for the most recent 2,000 orders.</p>}
    </>
  );
}
