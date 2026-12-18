import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerSession } from 'next-auth/next';
import { Download, FileText, Package } from 'lucide-react';
import { authOptions } from '@/lib/auth/config';
import { withTenant } from '@/lib/db/index';
import { formatMoney, formatRelative, marketplaceName, markupPercent } from '@/lib/format';
import { StatusPill } from '@/components/ui/StatusPill';
import { ProductThumb } from '@/components/ui/ProductThumb';

export const metadata: Metadata = { title: 'Listings' };
export const dynamic = 'force-dynamic';

interface Row {
  id: string;
  title: string | null;
  state: string;
  marketplace: string;
  list_price_cents: number | null;
  currency: string;
  image_urls: string[] | null;
  updated_at: string;
  supplier_price_cents: number | null;
}

export default async function ListingsPage() {
  const session = await getServerSession(authOptions);
  const tenantId = session?.user?.tenantId as string;

  const rows = await withTenant(tenantId, async (client) => {
    const result = await client.query(
      `SELECT l.id, l.title, l.state, l.marketplace, l.list_price_cents, l.currency, l.image_urls,
              l.updated_at, p.supplier_price_cents
         FROM listing_drafts l
         LEFT JOIN products p ON p.id = l.product_id
        WHERE l.tenant_id = $1
        ORDER BY l.updated_at DESC
        LIMIT 100`,
      [tenantId],
    );
    return result.rows as Row[];
  });

  return (
    <div className="space-y-3">
      <section className="flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Listings</h1>
          <p className="mt-1 text-sm text-muted-foreground">Drafts created from approved products. Edit, mark ready, and export.</p>
        </div>
        {rows.length > 0 && (
          <a href="/api/ebay/export/csv" className="btn-secondary h-10 self-start sm:self-auto">
            <Download className="h-4 w-4" /> Export all (CSV)
          </a>
        )}
      </section>

      {rows.length === 0 ? (
        <div className="island flex flex-col items-center p-12 text-center">
          <span className="icon-chip h-12 w-12"><FileText className="h-6 w-6" /></span>
          <h2 className="mt-4 font-semibold">No listing drafts yet</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Approve a product, then choose “Create listing draft” on its review page.
          </p>
          <Link href="/products?status=approved" className="btn-primary mt-5"><Package className="h-4 w-4" /> Approved products</Link>
        </div>
      ) : (
        <div className="island overflow-hidden">
          <ul className="divide-y divide-border">
            {rows.map((l) => {
              const markup = markupPercent(l.list_price_cents, l.supplier_price_cents);
              return (
                <li key={l.id}>
                  <Link href={`/listings/${l.id}/draft`} className="flex items-center gap-4 px-4 py-3.5 hover:bg-island-muted sm:px-5">
                    <ProductThumb src={l.image_urls?.[0]} alt="" size={52} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{l.title || 'Untitled listing'}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        <span>{marketplaceName(l.marketplace)}</span> · updated {formatRelative(l.updated_at)}
                      </span>
                    </span>
                    <span className="hidden text-right sm:block">
                      <span className="block text-sm font-semibold tabular-nums">{formatMoney(l.list_price_cents, l.currency)}</span>
                      <span className="block text-xs text-muted-foreground">{markup === null ? 'No price yet' : `${markup}% markup`}</span>
                    </span>
                    <StatusPill status={l.state} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
