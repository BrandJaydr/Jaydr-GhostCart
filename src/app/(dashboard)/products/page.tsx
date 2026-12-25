import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerSession } from 'next-auth/next';
import { ChevronLeft, ChevronRight, Images, Layers, Package, Search, UploadCloud, X } from 'lucide-react';
import { authOptions } from '@/lib/auth/config';
import { withTenant } from '@/lib/db/index';
import { formatMoney, formatRelative } from '@/lib/format';
import { likePattern } from '@/lib/search/like';
import { StatusPill } from '@/components/ui/StatusPill';
import { ProductThumb } from '@/components/ui/ProductThumb';

export const metadata: Metadata = { title: 'Products' };
export const dynamic = 'force-dynamic';

const PAGE_SIZE = 24;

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'pending_review', label: 'Needs review' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];

const SORTS = {
  newest: { label: 'Newest first', sql: 'p.imported_at DESC NULLS LAST, p.id' },
  oldest: { label: 'Oldest first', sql: 'p.imported_at ASC NULLS LAST, p.id' },
  cost_high: { label: 'Cost: high to low', sql: 'p.supplier_price_cents DESC, p.id' },
  cost_low: { label: 'Cost: low to high', sql: 'p.supplier_price_cents ASC, p.id' },
  title: { label: 'Title A–Z', sql: 'lower(p.title) ASC, p.id' },
} as const;
type SortKey = keyof typeof SORTS;

interface Row {
  id: string;
  title: string;
  review_status: string;
  supplier_price_cents: number;
  currency: string;
  availability: string;
  primary_image_url: string | null;
  image_count: number;
  variant_count: number;
  imported_at: string;
  supplier_name: string | null;
}

interface SearchParams {
  status?: string;
  q?: string;
  sort?: string;
  page?: string;
}

function hrefWith(current: { status: FilterKey; q: string; sort: SortKey; page: number }, patch: Partial<typeof current>): string {
  const next = { ...current, ...patch };
  const params = new URLSearchParams();
  if (next.status !== 'all') params.set('status', next.status);
  if (next.q) params.set('q', next.q);
  if (next.sort !== 'newest') params.set('sort', next.sort);
  if (next.page > 1) params.set('page', String(next.page));
  const qs = params.toString();
  return qs ? `/products?${qs}` : '/products';
}

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await getServerSession(authOptions);
  const tenantId = session?.user?.tenantId as string;

  const status: FilterKey = FILTERS.some((f) => f.key === searchParams.status) ? (searchParams.status as FilterKey) : 'all';
  const sort: SortKey = searchParams.sort && searchParams.sort in SORTS ? (searchParams.sort as SortKey) : 'newest';
  const q = (searchParams.q ?? '').trim().slice(0, 100);
  const requestedPage = Math.max(1, Number.parseInt(searchParams.page ?? '1', 10) || 1);

  const { rows, counts, total, page } = await withTenant(tenantId, async (client) => {
    // Shared filter: tenant + optional text search (title, source link, identifiers).
    const base: string[] = ['p.tenant_id = $1'];
    const values: unknown[] = [tenantId];
    if (q) {
      values.push(likePattern(q));
      base.push(`(p.title ILIKE $${values.length} ESCAPE '\\' OR p.source_url ILIKE $${values.length} ESCAPE '\\' OR p.identifiers::text ILIKE $${values.length} ESCAPE '\\')`);
    }

    const countRes = await client.query(
      `SELECT p.review_status, count(*)::int AS n FROM products p WHERE ${base.join(' AND ')} GROUP BY 1`,
      values,
    );
    const counts: Record<string, number> = { all: 0 };
    for (const r of countRes.rows) {
      counts[r.review_status] = r.n;
      counts.all += r.n;
    }

    const where = [...base];
    const listValues = [...values];
    if (status !== 'all') {
      listValues.push(status);
      where.push(`p.review_status = $${listValues.length}`);
    }
    const total = status === 'all' ? counts.all : counts[status] ?? 0;
    const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(requestedPage, lastPage);

    const result = await client.query(
      `SELECT p.id, p.title, p.review_status, p.supplier_price_cents, p.currency, p.availability,
              p.primary_image_url, p.imported_at,
              (CASE WHEN p.primary_image_url IS NULL THEN 0 ELSE 1 END
                 + coalesce(cardinality(p.additional_image_urls), 0))::int AS image_count,
              (SELECT count(*)::int FROM product_variants v WHERE v.product_id = p.id) AS variant_count,
              src.supplier_name
         FROM products p
         LEFT JOIN LATERAL (
           SELECT s.name AS supplier_name
             FROM product_sources ps
             JOIN suppliers s ON s.id = ps.supplier_id
            WHERE ps.product_id = p.id
            ORDER BY ps.created_at DESC
            LIMIT 1
         ) src ON true
        WHERE ${where.join(' AND ')}
        ORDER BY ${SORTS[sort].sql}
        LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
      listValues,
    );
    return { rows: result.rows as Row[], counts, total, page };
  });

  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = { status, q, sort, page };
  const firstShown = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastShown = Math.min(page * PAGE_SIZE, total);

  return (
    <div className="space-y-3">
      <section className="flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Products</h1>
          <p className="mt-1 text-sm text-muted-foreground">Everything you’ve imported. Review a product to approve it for listing.</p>
        </div>
        {/* The top bar carries "Import product" from the sm breakpoint up. */}
        <Link href="/import" className="btn-primary h-10 self-start sm:hidden">
          <UploadCloud className="h-4 w-4" /> Import product
        </Link>
      </section>

      {/* Toolbar island: status tabs, search and sort. Works without JavaScript (GET form). */}
      <div className="island-bar flex flex-col gap-2 rounded-[1.25rem] p-2 lg:flex-row lg:items-center">
        <nav aria-label="Filter products" className="-mx-1 flex gap-1 overflow-x-auto px-1 lg:flex-none">
          {FILTERS.map((f) => {
            const active = f.key === status;
            return (
              <Link
                key={f.key}
                href={hrefWith(current, { status: f.key, page: 1 })}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-sm ${
                  active ? 'bg-island font-semibold shadow-sm' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {f.label}
                <span className={`rounded-md px-1.5 text-xs tabular-nums ${active ? 'bg-[var(--accent-soft)] text-accent' : 'bg-island-muted'}`}>
                  {counts[f.key] ?? 0}
                </span>
              </Link>
            );
          })}
        </nav>

        <form action="/products" method="get" role="search" className="flex flex-1 flex-col gap-2 sm:flex-row lg:justify-end">
          {status !== 'all' && <input type="hidden" name="status" value={status} />}
          <div className="relative flex-1 lg:max-w-xs">
            <label htmlFor="product-search" className="sr-only">Search products</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              id="product-search"
              name="q"
              type="search"
              defaultValue={q}
              placeholder="Search title, SKU or link"
              className="field h-10 pl-9"
            />
          </div>
          <div className="flex gap-2">
            <label htmlFor="product-sort" className="sr-only">Sort</label>
            <select id="product-sort" name="sort" defaultValue={sort} className="field h-10 flex-1 sm:w-48 sm:flex-none">
              {Object.entries(SORTS).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
            </select>
            <button type="submit" className="btn-secondary h-10">Apply</button>
          </div>
        </form>
      </div>

      {q && (
        <p className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
          {total} {total === 1 ? 'result' : 'results'} for “{q}”
          <Link href={hrefWith(current, { q: '', page: 1 })} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
            <X className="h-3.5 w-3.5" /> Clear search
          </Link>
        </p>
      )}

      {rows.length === 0 ? (
        <div className="island flex flex-col items-center p-12 text-center">
          <span className="icon-chip h-12 w-12"><Package className="h-6 w-6" /></span>
          <h2 className="mt-4 font-semibold">{counts.all === 0 && !q ? 'No products yet' : 'Nothing here'}</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {counts.all === 0 && !q
              ? 'Import a product from a supplier to get started.'
              : q
                ? 'No products match your search.'
                : 'No products match this filter.'}
          </p>
          {counts.all === 0 && !q && <Link href="/import" className="btn-primary mt-5">Import a product</Link>}
        </div>
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((p) => {
              const costKnown = p.supplier_price_cents > 0;
              return (
                <li key={p.id}>
                  <Link href={`/products/${p.id}/review`} className="widget h-full gap-4 transition-transform hover:-translate-y-0.5">
                    <div className="flex items-start gap-4">
                      <ProductThumb src={p.primary_image_url} alt="" size={72} />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-sm font-semibold leading-snug" title={p.title}>{p.title}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{p.supplier_name ?? 'Unknown supplier'} · {formatRelative(p.imported_at)}</p>
                        <p className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1"><Images className="h-3.5 w-3.5" aria-hidden="true" />{p.image_count} {p.image_count === 1 ? 'image' : 'images'}</span>
                          {p.variant_count > 0 && (
                            <span className="inline-flex items-center gap-1"><Layers className="h-3.5 w-3.5" aria-hidden="true" />{p.variant_count} variations</span>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="mt-auto flex items-center justify-between gap-2">
                      {costKnown ? (
                        <span className="text-lg font-semibold tabular-nums">{formatMoney(p.supplier_price_cents, p.currency)}</span>
                      ) : (
                        <span className="text-sm font-medium text-amber-700 dark:text-amber-300">Cost needed</span>
                      )}
                      <StatusPill status={p.review_status} />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>

          {lastPage > 1 && (
            <nav aria-label="Pagination" className="flex items-center justify-between gap-3 px-1 text-sm">
              <span className="text-muted-foreground">Showing {firstShown}–{lastShown} of {total}</span>
              <div className="flex gap-2">
                {page > 1 ? (
                  <Link href={hrefWith(current, { page: page - 1 })} className="btn-secondary h-9" rel="prev">
                    <ChevronLeft className="h-4 w-4" /> Previous
                  </Link>
                ) : (
                  <span className="btn-secondary h-9 opacity-50" aria-disabled="true"><ChevronLeft className="h-4 w-4" /> Previous</span>
                )}
                {page < lastPage ? (
                  <Link href={hrefWith(current, { page: page + 1 })} className="btn-secondary h-9" rel="next">
                    Next <ChevronRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <span className="btn-secondary h-9 opacity-50" aria-disabled="true">Next <ChevronRight className="h-4 w-4" /></span>
                )}
              </div>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
