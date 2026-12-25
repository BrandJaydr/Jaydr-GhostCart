import { withTenant } from '@/lib/db/index';

/**
 * Dashboard data for one workspace, read live from the tenant's own rows
 * inside a tenant-scoped transaction (RLS applies). Replaces reading the
 * cross-tenant materialized views, which RLS cannot protect and which were
 * rebuilt on every request.
 */
export interface DashboardSummary {
  products: { total: number; pendingReview: number; approved: number; rejected: number };
  listings: { total: number; byState: Record<string, number> };
  importsByDay: Array<{ day: string; count: number }>;
  averageMarkupPercent: number | null;
  failedJobs7d: number;
  recentProducts: Array<{
    id: string;
    title: string;
    reviewStatus: string;
    priceCents: number;
    currency: string;
    imageUrl: string | null;
    importedAt: string;
  }>;
  recentListings: Array<{
    id: string;
    title: string;
    state: string;
    marketplace: string;
    priceCents: number | null;
    currency: string;
    updatedAt: string;
  }>;
}

const IMPORT_DAYS = 14;

export async function getDashboardSummary(tenantId: string): Promise<DashboardSummary> {
  return withTenant(tenantId, async (client) => {
    const [products, listings, imports, markup, failures, recentProducts, recentListings] =
      await Promise.all([
        client.query(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE review_status = 'pending_review')::int AS pending,
                  count(*) FILTER (WHERE review_status = 'approved')::int AS approved,
                  count(*) FILTER (WHERE review_status = 'rejected')::int AS rejected
             FROM products WHERE tenant_id = $1`,
          [tenantId],
        ),
        client.query(
          `SELECT state, count(*)::int AS count FROM listing_drafts
            WHERE tenant_id = $1 GROUP BY state`,
          [tenantId],
        ),
        client.query(
          `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, count(p.id)::int AS count
             FROM generate_series(current_date - ($2::int - 1), current_date, interval '1 day') AS d(day)
             LEFT JOIN products p
               ON p.tenant_id = $1 AND p.imported_at::date = d.day::date
            GROUP BY d.day ORDER BY d.day`,
          [tenantId, IMPORT_DAYS],
        ),
        client.query(
          `SELECT round(avg((l.list_price_cents - p.supplier_price_cents)::numeric
                            / NULLIF(p.supplier_price_cents, 0) * 100), 1) AS markup
             FROM listing_drafts l JOIN products p ON p.id = l.product_id
            WHERE l.tenant_id = $1 AND l.list_price_cents IS NOT NULL
              AND p.supplier_price_cents > 0`,
          [tenantId],
        ),
        client.query(
          `SELECT count(*)::int AS failed FROM jobs
            WHERE tenant_id = $1 AND status = 'failed' AND created_at > now() - interval '7 days'`,
          [tenantId],
        ),
        client.query(
          `SELECT id, title, review_status, supplier_price_cents, currency,
                  primary_image_url, imported_at
             FROM products WHERE tenant_id = $1
            ORDER BY imported_at DESC NULLS LAST LIMIT 5`,
          [tenantId],
        ),
        client.query(
          `SELECT id, title, state, marketplace, list_price_cents, currency, updated_at
             FROM listing_drafts WHERE tenant_id = $1
            ORDER BY updated_at DESC LIMIT 5`,
          [tenantId],
        ),
      ]);

    const byState: Record<string, number> = {};
    for (const row of listings.rows) byState[row.state as string] = row.count as number;
    const p = products.rows[0] ?? {};
    const markupValue = markup.rows[0]?.markup;

    return {
      products: {
        total: p.total ?? 0,
        pendingReview: p.pending ?? 0,
        approved: p.approved ?? 0,
        rejected: p.rejected ?? 0,
      },
      listings: {
        total: Object.values(byState).reduce((a, b) => a + b, 0),
        byState,
      },
      importsByDay: imports.rows.map((r) => ({ day: r.day as string, count: r.count as number })),
      averageMarkupPercent: markupValue === null || markupValue === undefined ? null : Number(markupValue),
      failedJobs7d: failures.rows[0]?.failed ?? 0,
      recentProducts: recentProducts.rows.map((r) => ({
        id: r.id,
        title: r.title ?? 'Untitled product',
        reviewStatus: r.review_status ?? 'pending_review',
        priceCents: Number(r.supplier_price_cents ?? 0),
        currency: r.currency ?? 'USD',
        imageUrl: r.primary_image_url ?? null,
        importedAt: new Date(r.imported_at ?? Date.now()).toISOString(),
      })),
      recentListings: recentListings.rows.map((r) => ({
        id: r.id,
        title: r.title || 'Untitled listing',
        state: r.state,
        marketplace: r.marketplace,
        priceCents: r.list_price_cents === null ? null : Number(r.list_price_cents),
        currency: r.currency ?? 'USD',
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
    };
  });
}
