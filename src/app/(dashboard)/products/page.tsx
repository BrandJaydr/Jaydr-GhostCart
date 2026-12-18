import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerSession } from 'next-auth/next';
import { Package, UploadCloud } from 'lucide-react';
import { authOptions } from '@/lib/auth/config';
import { withTenant } from '@/lib/db/index';
import { formatMoney, formatRelative } from '@/lib/format';
import { StatusPill } from '@/components/ui/StatusPill';
import { ProductThumb } from '@/components/ui/ProductThumb';

export const metadata: Metadata = { title: 'Products' };
export const dynamic = 'force-dynamic';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'pending_review', label: 'Needs review' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
] as const;

interface Row {
  id: string;
  title: string;
  review_status: string;
  supplier_price_cents: number;
  currency: string;
  availability: string;
  primary_image_url: string | null;
  imported_at: string;
  supplier_name: string | null;
}

export default async function ProductsPage({ searchParams }: { searchParams: { status?: string } }) {
  const session = await getServerSession(authOptions);
  const tenantId = session?.user?.tenantId as string;
  const status = FILTERS.some((f) => f.key === searchParams.status) ? searchParams.status! : 'all';

  const rows = await withTenant(tenantId, async (client) => {
    const result = await client.query(
      `SELECT DISTINCT ON (p.imported_at, p.id)
              p.id, p.title, p.review_status, p.supplier_price_cents, p.currency, p.availability,
              p.primary_image_url, p.imported_at, s.name AS supplier_name
         FROM products p
         LEFT JOIN product_sources ps ON ps.product_id = p.id
         LEFT JOIN suppliers s ON s.id = ps.supplier_id
        WHERE p.tenant_id = $1 ${status === 'all' ? '' : 'AND p.review_status = $2'}
        ORDER BY p.imported_at DESC NULLS LAST, p.id
        LIMIT 100`,
      status === 'all' ? [tenantId] : [tenantId, status],
    );
    return result.rows as Row[];
  });

  return (
    <div className="space-y-3">
      <section className="flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Products</h1>
          <p className="mt-1 text-sm text-muted-foreground">Everything you’ve imported. Review a product to approve it for listing.</p>
        </div>
        <Link href="/import" className="btn-primary h-10 self-start sm:self-auto">
          <UploadCloud className="h-4 w-4" /> Import product
        </Link>
      </section>

      <nav aria-label="Filter products" className="island-bar inline-flex flex-wrap gap-1 rounded-full p-1">
        {FILTERS.map((f) => {
          const active = f.key === status;
          return (
            <Link
              key={f.key}
              href={f.key === 'all' ? '/products' : `/products?status=${f.key}`}
              aria-current={active ? 'page' : undefined}
              className={`rounded-full px-4 py-2 text-sm ${active ? 'bg-island font-semibold shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {f.label}
            </Link>
          );
        })}
      </nav>

      {rows.length === 0 ? (
        <div className="island flex flex-col items-center p-12 text-center">
          <span className="icon-chip h-12 w-12"><Package className="h-6 w-6" /></span>
          <h2 className="mt-4 font-semibold">{status === 'all' ? 'No products yet' : 'Nothing here'}</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {status === 'all' ? 'Import a product from a supplier to get started.' : 'No products match this filter.'}
          </p>
          {status === 'all' && <Link href="/import" className="btn-primary mt-5">Import a product</Link>}
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => (
            <li key={p.id}>
              <Link href={`/products/${p.id}/review`} className="widget h-full gap-4 transition-transform hover:-translate-y-0.5">
                <div className="flex items-start gap-4">
                  <ProductThumb src={p.primary_image_url} alt="" size={72} />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-semibold leading-snug">{p.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{p.supplier_name ?? 'Supplier'} · {formatRelative(p.imported_at)}</p>
                  </div>
                </div>
                <div className="mt-auto flex items-center justify-between">
                  <span className="text-lg font-semibold tabular-nums">{formatMoney(p.supplier_price_cents, p.currency)}</span>
                  <StatusPill status={p.review_status} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
