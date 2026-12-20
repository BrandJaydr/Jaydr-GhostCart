import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerSession } from 'next-auth/next';
import {
  ArrowRight,
  UploadCloud,
  AlertTriangle,
} from 'lucide-react';
import { authOptions } from '@/lib/auth/config';
import { getDashboardSummary, type DashboardSummary } from '@/lib/dashboard/summary';
import { formatMoney, formatRelative, marketplaceName } from '@/lib/format';
import { loadSales, type SalesReport } from '@/lib/ebay/sales';
import { StatusPill } from '@/components/ui/StatusPill';
import { ProductThumb } from '@/components/ui/ProductThumb';

export const metadata: Metadata = { title: 'Dashboard' };
export const dynamic = 'force-dynamic';

function greeting(): string {
  const h = new Date().getUTCHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function StatWidget({
  label,
  value,
  hint,
  href,
}: {
  label: string;
  value: string;
  hint: string;
  href?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">{label}</span>
      </div>
      <p className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </>
  );
  return href ? (
    <Link href={href} className="widget transition-transform hover:-translate-y-0.5">{body}</Link>
  ) : (
    <div className="widget">{body}</div>
  );
}

function ImportsChart({ data }: { data: DashboardSummary['importsByDay'] }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  const total = data.reduce((a, d) => a + d.count, 0);
  return (
    <div className="widget lg:col-span-2">
      <div className="flex items-start justify-between">
        <div>
          <p className="widget-title">Imports, last 14 days</p>
          <p className="mt-3 text-3xl font-semibold tabular-nums">{total}</p>
        </div>
        <Link href="/import" className="btn-secondary h-9 px-3 text-xs">New import</Link>
      </div>
      <div className="mt-6 flex h-32 items-end gap-1.5" role="img" aria-label={`${total} imports in the last 14 days`}>
        {data.map((d, i) => (
          <div key={d.day} className="flex h-full flex-1 flex-col justify-end" title={`${d.day}: ${d.count}`}>
            {/* One hue: today is solid, earlier days are a lighter tint of the same colour. */}
            <div
              className={`w-full rounded-md ${d.count === 0 ? 'bg-island-muted' : i === data.length - 1 ? 'bg-primary-600 dark:bg-[var(--accent)]' : 'bg-primary-300 dark:bg-primary-700'}`}
              style={{ height: `${d.count > 0 ? Math.max(8, (d.count / max) * 100) : 6}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
        <span>{data[0]?.day.slice(5)}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function PipelineWidget({ s }: { s: DashboardSummary }) {
  const steps = [
    { label: 'Imported', value: s.products.total, href: '/products' },
    { label: 'Needs review', value: s.products.pendingReview, href: '/products?status=pending_review' },
    { label: 'Approved', value: s.products.approved, href: '/products?status=approved' },
    { label: 'Listing drafts', value: s.listings.total, href: '/listings' },
  ];
  const max = Math.max(1, ...steps.map((x) => x.value));
  return (
    <div className="widget">
      <p className="widget-title">Pipeline</p>
      <ul className="mt-5 space-y-4">
        {steps.map((step) => (
          <li key={step.label}>
            <Link href={step.href} className="group block">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground group-hover:text-foreground">{step.label}</span>
                <span className="font-semibold tabular-nums">{step.value}</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-island-muted">
                <div className="h-full rounded-full bg-primary-600 dark:bg-[var(--accent)]" style={{ width: `${(step.value / max) * 100}%` }} />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EmptyStart() {
  return (
    <div className="island p-8 sm:p-10">
      <p className="text-sm font-medium text-accent">Getting started</p>
      <h2 className="mt-2 max-w-xl text-2xl font-semibold tracking-tight text-balance">
        Import your first product to see the workflow end to end.
      </h2>
      <ol className="mt-6 grid gap-3 sm:grid-cols-3">
        {[
          ['1', 'Import', 'Paste a supplier product URL. The demo supplier works with any URL.'],
          ['2', 'Review', 'Check the normalized title, price and images, fix anything, then approve.'],
          ['3', 'List', 'Create a listing draft, set your price, and export it as CSV.'],
        ].map(([n, t, d]) => (
          <li key={n} className="rounded-2xl bg-island-muted p-4">
            <span className="text-xs font-semibold text-muted-foreground">Step {n}</span>
            <p className="mt-1 font-semibold">{t}</p>
            <p className="mt-1 text-sm text-muted-foreground">{d}</p>
          </li>
        ))}
      </ol>
      <Link href="/import" className="btn-primary mt-6 h-11">
        <UploadCloud className="h-4 w-4" /> Import a product
      </Link>
    </div>
  );
}

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);
  const tenantId = session?.user?.tenantId;
  const firstName = (session?.user?.name ?? '').split(' ')[0];

  let summary: DashboardSummary | null = null;
  let loadError = false;
  if (tenantId) {
    try {
      summary = await getDashboardSummary(tenantId);
    } catch (err) {
      console.error('[dashboard] summary failed:', (err as Error).message);
      loadError = true;
    }
  }

  // eBay sales are optional: no orders (or a failed read) simply hides the widget.
  let sales: SalesReport | null = null;
  if (tenantId) {
    try {
      const r = await loadSales(tenantId, 30, 0);
      const t = r.totals;
      if (t.orders + t.refundedOrders + t.cancelledOrders + t.otherCurrencyOrders > 0) sales = r;
    } catch (err) {
      console.error('[dashboard] eBay sales failed:', (err as Error).message);
    }
  }

  return (
    <div className="space-y-3">
      <section className="flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {greeting()}{firstName ? `, ${firstName}` : ''}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {summary && summary.products.pendingReview > 0
              ? `${summary.products.pendingReview} product${summary.products.pendingReview === 1 ? '' : 's'} waiting for your review.`
              : 'Here’s where your catalog stands.'}
          </p>
        </div>
        {summary && summary.products.pendingReview > 0 && (
          <Link href="/products?status=pending_review" className="btn-primary h-10 self-start sm:self-auto">
            Review products <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </section>

      {loadError && (
        <div className="island flex items-center gap-3 p-5 text-sm" role="alert">
          <AlertTriangle className="h-5 w-5 text-amber-500" />
          The dashboard couldn’t load its data. Check the database connection and refresh.
        </div>
      )}

      {summary && summary.products.total === 0 && <EmptyStart />}

      {summary && (
        <>
          <section aria-label="Key numbers" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatWidget label="Products" value={String(summary.products.total)} hint={`${summary.products.approved} approved`} href="/products" />
            <StatWidget label="Needs review" value={String(summary.products.pendingReview)} hint="Waiting for approval" href="/products?status=pending_review" />
            <StatWidget label="Listing drafts" value={String(summary.listings.total)} hint={`${summary.listings.byState.ready_for_review ?? 0} ready`} href="/listings" />
            <StatWidget
              label="Avg. markup"
              value={summary.averageMarkupPercent === null ? '—' : `${summary.averageMarkupPercent}%`}
              hint={summary.failedJobs7d > 0 ? `${summary.failedJobs7d} failed jobs this week` : 'Over supplier cost'}
            />
          </section>

          {sales && (
            <section aria-label="eBay sales">
              <Link href="/selling?status=sales" className="widget flex flex-col gap-3 transition-transform hover:-translate-y-0.5 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  <span className="widget-title">eBay sales, last 30 days</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {sales.totals.unknownCostOrders > 0
                      ? `${sales.totals.unknownCostOrders} of ${sales.totals.orders} orders have no supplier cost yet`
                      : 'After eBay fees and supplier cost'}
                  </span>
                </span>
                <span className="grid grid-cols-3 gap-4 sm:gap-8 sm:text-right">
                  <span>
                    <span className="block text-xs text-muted-foreground">Profit</span>
                    <span className="text-lg font-semibold tabular-nums sm:text-xl">{formatMoney(sales.totals.profitCents, sales.totals.currency)}</span>
                  </span>
                  <span>
                    <span className="block text-xs text-muted-foreground">Sales</span>
                    <span className="text-lg font-semibold tabular-nums sm:text-xl">{formatMoney(sales.totals.revenueCents, sales.totals.currency)}</span>
                  </span>
                  <span>
                    <span className="block text-xs text-muted-foreground">Orders</span>
                    <span className="text-lg font-semibold tabular-nums sm:text-xl">{sales.totals.orders}</span>
                  </span>
                </span>
              </Link>
            </section>
          )}

          <section className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <ImportsChart data={summary.importsByDay} />
            <PipelineWidget s={summary} />
          </section>

          <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="widget">
              <div className="flex items-center justify-between">
                <p className="widget-title">Recent imports</p>
                <Link href="/products" className="text-xs font-medium text-accent hover:underline">View all</Link>
              </div>
              {summary.recentProducts.length === 0 ? (
                <p className="mt-6 text-sm text-muted-foreground">No products yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {summary.recentProducts.map((p) => (
                    <li key={p.id}>
                      <Link href={`/products/${p.id}/review`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-island-muted">
                        <ProductThumb src={p.imageUrl} alt="" size={44} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{p.title}</span>
                          <span className="block text-xs text-muted-foreground">{p.priceCents > 0 ? formatMoney(p.priceCents, p.currency) : 'Cost needed'} · {formatRelative(p.importedAt)}</span>
                        </span>
                        <StatusPill status={p.reviewStatus} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="widget">
              <div className="flex items-center justify-between">
                <p className="widget-title">Recent listings</p>
                <Link href="/listings" className="text-xs font-medium text-accent hover:underline">View all</Link>
              </div>
              {summary.recentListings.length === 0 ? (
                // Empty state with the next step as a button, not a box inside the card.
                <div className="mt-4">
                  <p className="text-sm text-muted-foreground">
                    {summary.products.approved > 0
                      ? `No listing drafts yet. You have ${summary.products.approved} approved ${summary.products.approved === 1 ? 'product' : 'products'} ready to turn into one.`
                      : 'No listing drafts yet. Approve a product first, then create its draft from the review page.'}
                  </p>
                  {summary.products.total > 0 && (
                    <Link
                      href={summary.products.approved > 0 ? '/products?status=approved' : '/products?status=pending_review'}
                      className="btn-secondary mt-4 h-10"
                    >
                      {summary.products.approved > 0 ? 'Open approved products' : 'Review products'} <ArrowRight className="h-4 w-4" />
                    </Link>
                  )}
                </div>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {summary.recentListings.map((l) => (
                    <li key={l.id}>
                      <Link href={`/listings/${l.id}/draft`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-island-muted">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{l.title}</span>
                          <span className="block text-xs text-muted-foreground">{marketplaceName(l.marketplace)} · {formatMoney(l.priceCents, l.currency)} · {formatRelative(l.updatedAt)}</span>
                        </span>
                        <StatusPill status={l.state} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
