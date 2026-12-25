import { randomUUID } from 'node:crypto';
import { db, setTenantContextOn } from '../db/index';
import type { CanonicalProduct, CanonicalVariant } from '../types/canonical';
import type { PoolClient } from 'pg';

const SUPPLIER_NAMES: Record<string, string> = {
  mock: 'Demo Supplier',
  csv: 'CSV Feed',
  aliexpress: 'AliExpress',
};

/** Resolve (or create) the tenant's suppliers row for an adapter id. */
async function resolveSupplierRow(client: PoolClient, tenantId: string, adapterId: string): Promise<string | null> {
  const existing = await client.query(
    `SELECT id FROM suppliers WHERE tenant_id = $1 AND adapter_id = $2 LIMIT 1`,
    [tenantId, adapterId],
  );
  if (existing.rows[0]?.id) return existing.rows[0].id as string;
  const created = await client.query(
    `INSERT INTO suppliers (tenant_id, adapter_id, name, config)
     VALUES ($1, $2, $3, '{}'::jsonb)
     ON CONFLICT (tenant_id, adapter_id) DO NOTHING
     RETURNING id`,
    [tenantId, adapterId, SUPPLIER_NAMES[adapterId] ?? adapterId],
  );
  return (created.rows[0]?.id as string | undefined) ?? null;
}

/**
 * Replace a product's variations with the freshly imported set.
 * Re-imports refresh price/stock; SKUs no longer offered are removed.
 */
export async function replaceVariants(
  client: Pick<PoolClient, 'query'>,
  tenantId: string,
  productId: string,
  variants: CanonicalVariant[],
): Promise<void> {
  await client.query(`DELETE FROM product_variants WHERE tenant_id = $1 AND product_id = $2`, [tenantId, productId]);
  const seen = new Set<string>();
  let position = 0;
  for (const v of variants) {
    if (!v.sku || seen.has(v.sku)) continue;
    seen.add(v.sku);
    await client.query(
      `INSERT INTO product_variants
         (tenant_id, product_id, position, sku, options, price_cents, currency, stock, image_url)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
      [
        tenantId,
        productId,
        position++,
        v.sku,
        JSON.stringify(v.options ?? {}),
        v.priceCents,
        (v.currency || 'USD').slice(0, 3).toUpperCase(),
        v.stock,
        v.imageUrl,
      ],
    );
  }
}

/**
 * Persist a normalized CanonicalProduct (products, product_sources, jobs,
 * audit_events) in one transaction. Shared by the BullMQ worker and the
 * inline import path used when no queue is configured.
 *
 * Relative imports only: the worker runs under tsx without the `@/` alias.
 */

export interface PersistContext {
  jobId?: string | undefined;
  tenantId: string;
  idempotencyKey: string;
  durationMs?: number | undefined;
}

/** Average per-field normalization confidence → 0..1 completeness score. */
export function computeCompleteness(product: CanonicalProduct): number {
  if (!product.confidence || product.confidence.length === 0) return 0;
  const sum = product.confidence.reduce((acc, c) => acc + (c.score ?? 0), 0);
  return Math.round((sum / product.confidence.length) * 100) / 100;
}

/** Persist a normalized CanonicalProduct to PostgreSQL within a transaction. */
export async function persistImport(
  product: CanonicalProduct,
  ctx: PersistContext,
): Promise<string> {
  const productId = randomUUID();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await setTenantContextOn(client, product.tenantId);

    // Core product record (canonical fields → migrated columns, incl. 0002 additions).
    // `user_corrections` is initialized empty so the correction workflow has a stable base.
    await client.query(
      `INSERT INTO products
         (id, tenant_id, title, description, supplier_price_cents, currency,
          availability, primary_image_url, identifiers, additional_image_urls,
          confidence, imported_at, last_refreshed_at, source_url, user_corrections,
          review_status, import_duration_ms, normalization_completeness)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11::jsonb, $12, $13, $14,
               '{}'::jsonb, 'pending_review', $15, $16)
       ON CONFLICT (tenant_id, source_url) DO UPDATE
         SET title = EXCLUDED.title,
             description = EXCLUDED.description,
             supplier_price_cents = EXCLUDED.supplier_price_cents,
             currency = EXCLUDED.currency,
             availability = EXCLUDED.availability,
             primary_image_url = EXCLUDED.primary_image_url,
             identifiers = EXCLUDED.identifiers,
             additional_image_urls = EXCLUDED.additional_image_urls,
             confidence = EXCLUDED.confidence,
             last_refreshed_at = now(),
             import_duration_ms = EXCLUDED.import_duration_ms,
             normalization_completeness = EXCLUDED.normalization_completeness,
             review_status = 'pending_review'`,
      [
        productId,
        product.tenantId,
        product.title,
        product.description,
        product.supplierPriceCents,
        product.currency,
        product.availability,
        product.primaryImageUrl,
        JSON.stringify(product.identifiers),
        product.additionalImageUrls,
        JSON.stringify(product.confidence),
        product.importedAt,
        product.lastRefreshedAt,
        product.sourceUrl,
        ctx.durationMs ?? null,
        computeCompleteness(product),
      ],
    );

    // Traceability: link the persisted product to its suppliers row via
    // product_sources (raw_source_metadata preserved). The canonical supplierId
    // is the adapterId (text); resolve the UUID suppliers row by adapter_id.
    // Never fail the whole import for traceability.
    const supplierId = await resolveSupplierRow(client, product.tenantId, product.supplierId);

    // ON CONFLICT (tenant_id, source_url) updates the existing row and keeps its original
    // id; read back the true id so product_sources references the right product.
    const productRow = await client.query(
      `SELECT id FROM products WHERE tenant_id = $1 AND source_url = $2 LIMIT 1`,
      [product.tenantId, product.sourceUrl],
    );
    const persistedProductId: string = productRow.rows[0]?.id ?? productId;

    await replaceVariants(client, product.tenantId, persistedProductId, product.variants ?? []);

    if (supplierId) {
      await client.query(
        `INSERT INTO product_sources
           (product_id, tenant_id, supplier_id, source_url, raw_source_metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, now())`,
        [
          persistedProductId,
          product.tenantId,
          supplierId,
          product.sourceUrl,
          JSON.stringify(product.rawSourceMetadata),
        ],
      );
    }

    // Jobs table: upsert by idempotency_key (dedup).
    await client.query(
      `INSERT INTO jobs
         (id, tenant_id, type, payload, idempotency_key, status, attempts,
          last_error, created_at, completed_at)
       VALUES ($1, $2, 'product.import', $3, $4, 'completed', 0, NULL, now(), now())
       ON CONFLICT (idempotency_key) DO UPDATE
         SET status = 'completed', completed_at = now(), last_error = NULL`,
      [
        randomUUID(),
        product.tenantId,
        JSON.stringify({
          jobId: ctx.jobId,
          productId: persistedProductId,
          url: product.sourceUrl,
          supplierId: product.supplierId,
        }),
        ctx.idempotencyKey,
      ],
    );

    // Audit event — immutable (INSERT only, per Production Blueprint §6.1).
    await client.query(
      `INSERT INTO audit_events
         (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
       VALUES ($1, NULL, 'product.imported', 'products', $2, $3, now())`,
      [
        product.tenantId,
        persistedProductId,
        JSON.stringify({
          url: product.sourceUrl,
          supplierId: product.supplierId,
          variants: product.variants?.length ?? 0,
          images: (product.primaryImageUrl ? 1 : 0) + product.additionalImageUrls.length,
        }),
      ],
    );

    await client.query('COMMIT');
    return persistedProductId;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
