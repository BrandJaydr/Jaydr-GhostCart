import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerSession } from 'next-auth/next';
import { AlertTriangle, ExternalLink, Eye, Store } from 'lucide-react';
import { authOptions } from '@/lib/auth/config';
import { withTenant } from '@/lib/db/index';
import { formatMoney, formatRelative, formatTimeLeft } from '@/lib/format';
import { ProductThumb } from '@/components/ui/ProductThumb';
import { loadSales, parseRange } from '@/lib/ebay/sales';
import { ConnectButton, SyncButton } from './SellingActions';
import { SalesPanel } from './SalesPanel';

export const metadata: Metadata = { title: 'Selling on eBay' };
export const dynamic = 'force-dynamic';

const STATUSES = ['active', 'sold', 'unsold', 'ended'] as const;
type Status = (typeof STATUSES)[number];
const STATUS_LABEL: Record<Status, string> = { active: 'Active', sold: 'Sold', unsold: 'Unsold', ended: 'Ended' };

/** Whitelisted sort options. Values are SQL, never taken from the request. */
const SORTS = {
  watchers: { label: 'Most watched', sql: 'watch_count DESC, title ASC' },
  ending: { label: 'Ending soon', sql: 'end_time ASC NULLS LAST, title ASC' },
  price: { label: 'Highest price', sql: 'price_cents DESC NULLS LAST, title ASC' },
  recent: { label: 'Recently synced', sql: 'synced_at DESC, title ASC' },
} as const;
type SortKey = keyof typeof SORTS;

interface Row {
  id: string;
  item_id: string;
  title: string;
  sku: string | null;
  status: Status;
  view_url: string | null;
  image_url: string | null;
  price_cents: number | null;
  currency: string;
  quantity_available: number | null;
  quantity_sold: number;
  watch_count: number;
  bid_count: number;
  best_offer_count: number;
  end_time: string | null;
  listing_type: string | null;
  listing_draft_id: string | null;
}

interface Connection {
  last_sync_at: string | null;
  last_sync_error: string | null;
  needs_reconnect: boolean;
  environment: string | null;
}

export default async function SellingPage({ searchParams }: { searchParams: { status?: string; sort?: string; days?: string } }) {
  const session = await getServerSession(authOptions);
  const tenantId = session?.user?.tenantId as string;

  const showSales = searchParams.status === 'sales';
  const status: Status = (STATUSES as readonly string[]).includes(searchParams.status ?? '') ? (searchParams.status as Status) : 'active';
  const sort: SortKey = searchParams.sort && searchParams.sort in SORTS ? (searchParams.sort as SortKey) : status === 'active' ? 'watchers' : 'recent';

  const { conn, counts, watchers, rows } = await withTenant(tenantId, async (client) => {
    const c = await client.query(
      `SELECT last_sync_at, last_sync_error, needs_reconnect, environment
         FROM marketplace_connections
        WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
        ORDER BY connected_at DESC LIMIT 1`,
      [tenantId],
    );
    const n = await client.query(
      `SELECT status, COUNT(*)::int AS n, COALESCE(SUM(watch_count), 0)::int AS watchers
         FROM ebay_listings WHERE tenant_id = $1 GROUP BY status`,
      [tenantId],
    );
    const r = await client.query(
      `SELECT id, item_id, title, sku, status, view_url, image_url, price_cents, currency, quantity_available,
              quantity_sold, watch_count, bid_count, best_offer_count, end_time, listing_type, listing_draft_id
         FROM ebay_listings
        WHERE tenant_id = $1 AND status = $2
        ORDER BY ${SORTS[sort].sql}
        LIMIT 200`,
      [tenantId, status],
    );
    const counts: Record<Status, number> = { active: 0, sold: 0, unsold: 0, ended: 0 };
    let watchers = 0;
    for (const row of n.rows as { status: Status; n: number; watchers: number }[]) {
      counts[row.status] = row.n;
      if (row.status === 'active') watchers = row.watchers;
    }
    return { conn: c.rows[0] as Connection | undefined, counts, watchers, rows: r.rows as Row[] };
  });

  const sales = showSales && conn ? await loadSales(tenantId, parseRange(searchParams.days)) : null;

  const environment = process.env.EBAY_ENVIRONMENT === 'production' ? 'production' : 'sandbox';
  const tabHref = (s: Status) => `/selling?status=${s}`;
  const sortHref = (k: SortKey) => `/selling?status=${status}&sort=${k}`;
  const tabs = STATUSES.filter((s) => s !== 'ended' || counts.ended > 0);
  const total = counts.active + counts.sold + counts.unsold + counts.ended;

  return (
    <div className="space-y-3">
      <section className="flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Selling on eBay</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            What your eBay account is selling right now, with how many people are watching each item.
          </p>
        </div>
        {conn && !conn.needs_reconnect && (
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <SyncButton />
            <span className="px-1 text-xs text-muted-foreground">
              {conn.last_sync_at ? `Last synced ${formatRelative(conn.last_sync_at)}` : 'Not synced yet'}
              {conn.environment === 'sandbox' && ' · eBay sandbox'}
            </span>
          </div>
        )}
      </section>

      {!conn ? (
        <div className="island flex flex-col items-center p-12 text-center">
          <span className="icon-chip h-12 w-12"><Store className="h-6 w-6" /></span>
          <h2 className="mt-4 font-semibold">Connect your eBay account</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            GhostCart will read your active, sold and unsold listings, including watchers. It only reads. Nothing on eBay is changed.
          </p>
          <div className="mt-5"><ConnectButton environment={environment} /></div>
          {environment === 'sandbox' && <p className="mt-3 text-xs text-muted-foreground">This connects eBay’s sandbox (test) site.</p>}
        </div>
      ) : (
        <>
          {conn.needs_reconnect && (
            <div role="alert" className="island flex flex-col gap-3 border border-amber-500/40 p-4 sm:flex-row sm:items-center">
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" aria-hidden="true" />
              <p className="flex-1 text-sm">
                <span className="font-semibold">eBay needs you to reconnect.</span> The saved connection no longer works, so syncing is paused.
              </p>
              <ConnectButton environment={conn.environment === 'production' ? 'production' : 'sandbox'} label="Reconnect eBay" />
            </div>
          )}
          {!conn.needs_reconnect && conn.last_sync_error && (
            <div role="status" className="island flex items-start gap-3 p-4 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
              <p><span className="font-semibold">The last sync had a problem.</span> {conn.last_sync_error}</p>
            </div>
          )}

          {total > 0 && !showSales && (
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Active" value={counts.active} />
              <Stat label="Watchers" value={watchers} hint="across active items" />
              <Stat label="Sold" value={counts.sold} hint="last 60 days" />
            </div>
          )}

          <div className="island overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
              <nav aria-label="Listing status" className="flex gap-1">
                {tabs.map((s) => (
                  <Link
                    key={s}
                    href={tabHref(s)}
                    aria-current={!showSales && s === status ? 'page' : undefined}
                    className={`flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-sm ${
                      !showSales && s === status ? 'bg-[var(--accent-soft)] font-semibold text-accent' : 'text-muted-foreground hover:bg-island-muted hover:text-foreground'
                    }`}
                  >
                    {STATUS_LABEL[s]} <span className="tabular-nums text-xs">{counts[s]}</span>
                  </Link>
                ))}
                <Link
                  href="/selling?status=sales"
                  aria-current={showSales ? 'page' : undefined}
                  className={`flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-sm ${
                    showSales ? 'bg-[var(--accent-soft)] font-semibold text-accent' : 'text-muted-foreground hover:bg-island-muted hover:text-foreground'
                  }`}
                >
                  Sales &amp; profit
                </Link>
              </nav>
              {!showSales && status === 'active' && rows.length > 1 && (
                <nav aria-label="Sort" className="flex items-center gap-1 text-xs text-muted-foreground">
                  {(['watchers', 'ending', 'price'] as const).map((k) => (
                    <Link
                      key={k}
                      href={sortHref(k)}
                      aria-current={k === sort ? 'true' : undefined}
                      className={`rounded-lg px-2.5 py-2 ${k === sort ? 'bg-island-muted font-semibold text-foreground' : 'hover:text-foreground'}`}
                    >
                      {SORTS[k].label}
                    </Link>
                  ))}
                </nav>
              )}
            </div>

            {showSales ? null : rows.length === 0 ? (
              <div className="flex flex-col items-center p-10 text-center">
                {total === 0 ? (
                  <>
                    <h2 className="font-semibold">No listings pulled in yet</h2>
                    <p className="mt-1 max-w-sm text-sm text-muted-foreground">Sync to read your eBay account.</p>
                    {!conn.needs_reconnect && <div className="mt-4"><SyncButton label="Sync now" primary /></div>}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">No {STATUS_LABEL[status].toLowerCase()} listings.</p>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {rows.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 px-3 py-3 sm:gap-4 sm:px-5">
                    <ProductThumb src={l.image_url} alt="" size={52} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        {l.view_url ? (
                          <a href={l.view_url} target="_blank" rel="noopener noreferrer" className="truncate text-sm font-semibold hover:text-accent hover:underline">
                            {l.title || l.item_id}
                          </a>
                        ) : (
                          <span className="truncate text-sm font-semibold">{l.title || l.item_id}</span>
                        )}
                        {l.view_url && <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Opens on eBay" />}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {formatMoney(l.price_cents, l.currency)}
                        {l.listing_type === 'Chinese' && ` · ${l.bid_count} ${l.bid_count === 1 ? 'bid' : 'bids'}`}
                        {l.quantity_available !== null && status === 'active' && ` · ${l.quantity_available} available`}
                        {l.quantity_sold > 0 && ` · ${l.quantity_sold} sold`}
                        {l.sku && <> · <span className="font-mono">{l.sku}</span></>}
                      </span>
                      {l.listing_draft_id && (
                        <Link href={`/listings/${l.listing_draft_id}/draft`} className="mt-0.5 inline-block text-xs text-accent hover:underline">
                          GhostCart draft
                        </Link>
                      )}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                      <span
                        className="inline-flex items-center gap-1 text-sm font-semibold tabular-nums"
                        title={`${l.watch_count} ${l.watch_count === 1 ? 'person is' : 'people are'} watching`}
                      >
                        <Eye className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        {l.watch_count}
                        <span className="sr-only"> watching</span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {l.best_offer_count > 0 ? `${l.best_offer_count} ${l.best_offer_count === 1 ? 'offer' : 'offers'}` : status === 'active' ? formatTimeLeft(l.end_time) : ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {sales && <SalesPanel report={sales} />}
        </>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="widget">
      <span className="text-sm text-muted-foreground">{label}</span>
      <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
