/**
 * Worker Process Entrypoint — Stage 2
 *
 * Registers BullMQ workers that process async jobs from the queue.
 * Runs as a separate process: `npm run worker`
 *
 * Stage 1: Registered `product.import`; processor resolved the supplier adapter,
 *          normalized the product, and persisted it with graceful degradation.
 * Stage 2: Added `product_sources` traceability, review-before-use gate +
 *          import instrumentation on persisting products, dead-letter queue
 *          dispatch on final failure, and a `product.refresh` worker.
 * Stage 3: @agent:atlas Add listingQueue worker for marketplace submission.
 *
 * Reference: Production Blueprint §3.1 — "single worker process and durable queue"
 */

import { Worker, type Job } from 'bullmq';
import { redis } from '../lib/queue/index.js';
import { db, setTenantContextOn, withTenant } from '../lib/db/index.js';
import { getSupplierAdapter } from '../lib/adapters/factory.js';
import { getEBayClient } from '../lib/adapters/ebay/ebay-client.js';
import { mapListingDraftToEBayListing, validateEBayListing } from '../lib/adapters/ebay/listing-mapper.js';
import type { CanonicalProduct } from '../lib/types/canonical.js';
import { randomUUID } from 'node:crypto';
import { notify } from '../lib/alerts/index.js';
import { processScheduledRefreshes } from './scheduler.js';
import {
  ALIEXPRESS_TOKEN_REFRESH_INTERVAL_MS,
  processAliExpressTokenRefreshes,
} from './aliexpress-token-refresh.js';

console.warn('[Worker] Starting GhostCart worker process...');

// GC-301: Repeatable-job scheduler tick for scheduled_refreshes
const SCHEDULER_INTERVAL_MS = 60_000;
const schedulerTimer = setInterval(() => {
  void processScheduledRefreshes().catch((err) => {
    console.error('[Worker] Scheduled refresh tick failed:', (err as Error).message);
  });
}, SCHEDULER_INTERVAL_MS);

// Run initial check on startup
void processScheduledRefreshes().catch((err) => {
  console.error('[Worker] Initial scheduled refresh check failed:', (err as Error).message);
});

// GC-303: rotate expiring AliExpress tokens on a dedicated tick. Failures are
// alerted inside the processor (see aliexpress-token-refresh.ts); this catch is
// only for a fatal sweep error, and never stops the interval.
const tokenRefreshTimer = setInterval(() => {
  void processAliExpressTokenRefreshes().catch((err) => {
    console.error('[Worker] AliExpress token refresh tick failed:', (err as Error).message);
  });
}, ALIEXPRESS_TOKEN_REFRESH_INTERVAL_MS);

/**
 * Persistence helpers for the product.import worker.
 *
 * @agent:archivist These assume @agent:archivist completes the 0001_init.sql
 * TODOs (seeded tenant/supplier rows, RLS, CHECK constraints, indexes). Any
 * persistence failure is caught so the worker still returns the normalized
 * product (graceful degradation — Option C) instead of retry-looping BullMQ.
 */

interface PersistContext {
  jobId?: string | undefined;
  tenantId: string;
  idempotencyKey: string;
  durationMs?: number | undefined;
}

/** Average per-field normalization confidence → 0..1 completeness score. */
function computeCompleteness(product: CanonicalProduct): number {
  if (!product.confidence || product.confidence.length === 0) return 0;
  const sum = product.confidence.reduce((acc, c) => acc + (c.score ?? 0), 0);
  return Math.round((sum / product.confidence.length) * 100) / 100;
}

/** Persist a normalized CanonicalProduct to PostgreSQL within a transaction. */
async function persistImport(
  product: CanonicalProduct,
  ctx: PersistContext,
): Promise<void> {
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
       ON CONFLICT (source_url) DO UPDATE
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
    const supplierRes = await client.query(
      `SELECT id FROM suppliers WHERE tenant_id = $1 AND adapter_id = $2 LIMIT 1`,
      [product.tenantId, product.supplierId],
    );
    const supplierId = supplierRes.rows[0]?.id ?? null;

    // ON CONFLICT (source_url) updates the existing row and keeps its original
    // id; read back the true id so product_sources references the right product.
    const productRow = await client.query(
      `SELECT id FROM products WHERE source_url = $1 LIMIT 1`,
      [product.sourceUrl],
    );
    const persistedProductId = productRow.rows[0]?.id ?? productId;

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
          productId,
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
        productId,
        JSON.stringify({ url: product.sourceUrl, supplierId: product.supplierId }),
      ],
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Record a failed import job in audit_events + jobs tables (best-effort). */
async function recordJobFailure(
  job: Job | undefined,
  errorMessage: string,
): Promise<void> {
  if (!job) {
    console.error('[Worker] Import job failed with no job reference:', errorMessage);
    return;
  }
  const { tenantId, idempotencyKey, supplierId, url } = job.data ?? {};
  try {
    await db.query(
      `INSERT INTO audit_events
         (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
       VALUES ($1, NULL, 'product.import_failed', 'jobs', NULL, $2, now())
       ON CONFLICT DO NOTHING`,
      [
        tenantId,
        JSON.stringify({
          bullJobId: job.id,
          supplierId,
          url,
          error: errorMessage,
          attempts: job.attemptsMade,
        }),
      ],
    );
  } catch {
    /* DB unavailable — log below */
  }
  try {
    await db.query(
      `INSERT INTO jobs
         (id, tenant_id, type, payload, idempotency_key, status, attempts,
          last_error, created_at, completed_at)
       VALUES ($1, $2, 'product.import', '{}', $3, 'failed', $4, $5, now(), now())
       ON CONFLICT (idempotency_key) DO UPDATE
         SET status = 'failed', last_error = $5, attempts = jobs.attempts + 1`,
      [
        randomUUID(),
        tenantId,
        idempotencyKey,
        job.attemptsMade ?? 0,
        errorMessage,
      ],
    );
  } catch (err) {
    console.error('[Worker] Could not record job failure in DB:', (err as Error).message);
  }
}

// ─── Product Import Worker ────────────────────────────────────────────────────
// @agent:atlas Implement job processor to call ISupplierAdapter.importProduct()
// @agent:atlas Add: tenant_id propagation, audit event creation, error classification

export const importWorker = new Worker(
  'product.import',
  async (job) => {
    const { url, supplierId, tenantId, idempotencyKey } = job.data;

    // 1. Resolve supplier adapter via the factory (@agent:atlas handoff).
    const adapter = getSupplierAdapter(supplierId);
    if (!adapter) {
      throw new Error(`Unknown supplier adapter: ${supplierId}`);
    }

    // 2. Import & normalize to a CanonicalProduct (instrument duration).
    const startedAt = Date.now();
    const product = await adapter.importProduct(url, tenantId);
    const durationMs = Date.now() - startedAt;

    // 3. Persist — graceful degradation (Option C). If Postgres is unavailable
    //    or @agent:archivist's schema TODOs aren't complete yet, the import
    //    result is still returned so the job doesn't retry-loop.
    let persisted = true;
    try {
      await persistImport(product, { jobId: job.id, tenantId, idempotencyKey, durationMs });
    } catch (err) {
      persisted = false;
      const msg = `DB persistence failed for import ${job.id ?? '?'}: ${(err as Error).message}`;
      console.error(`[Worker] ${msg}`);
      // Best-effort audit of the persistence failure (won't throw if DB is down).
      try {
        await db.query(
          `INSERT INTO audit_events
             (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
           VALUES ($1, NULL, 'product.import_failed', 'products', NULL, $2, now())`,
          [tenantId, JSON.stringify({ jobId: job.id, supplierId, url, error: msg })],
        );
      } catch {
        /* DB unavailable — nothing more to do; result is in the job payload */
      }
    }

    // 4. Result — always returned (graceful degradation per Option C).
    return { productId: product.id, persisted };
  },
  {
    connection: redis,
    concurrency: 5, // TODO: @agent:archivist tune based on DB pool size
  },
);

importWorker.on('completed', (job) => {
  console.warn(`[Worker] Import job ${job.id} completed`);
});

/** Move an exhausted job to the durable dead-letter queue (best-effort). */
async function dispatchToDeadLetter(
  job: Job,
  errorMessage: string,
): Promise<void> {
  const { tenantId, supplierId, url, idempotencyKey } = job.data ?? {};
  try {
    await db.query(
      `INSERT INTO dead_letter_queue
         (tenant_id, queue, bull_job_id, payload, error, attempts, created_at)
       VALUES ($1, 'product.import', $2, $3, $4, $5, now())`,
      [
        tenantId,
        job.id,
        JSON.stringify({ supplierId, url, idempotencyKey }),
        errorMessage,
        job.attemptsMade ?? 0,
      ],
    );
  } catch (err) {
    console.error('[Worker] Could not write dead-letter entry:', (err as Error).message);
  }
}

importWorker.on('failed', (job, err) => {
  console.error(`[Worker] Import job ${job?.id} failed:`, err.message);
  void recordJobFailure(job, err.message);
  if (job && job.attemptsMade >= (job.opts?.attempts ?? 3)) {
    void dispatchToDeadLetter(job, err.message).then(() =>
      console.warn(`[Worker] Import job ${job.id} moved to dead-letter queue`),
    );
    void notify({
      tenantId: job.data?.tenantId ?? null,
      alertType: 'job.failed_final',
      severity: 'critical',
      message: `Import job ${job.id} failed after ${job.attemptsMade} attempts; moved to DLQ`,
      payload: {
        queue: 'product.import',
        jobId: job.id,
        error: err.message,
        attempts: job.attemptsMade,
      },
    });
  }
});

// ─── Product Refresh Worker ───────────────────────────────────────────────────
// Stage 2: refreshes an already-imported product from its supplier feed by
// re-running the adapter's fetchProduct and re-persisting (upsert).
// Stage 4: Extended to handle stock/price refresh with change detection and logging.
export const refreshWorker = new Worker(
  'product.refresh',
  async (job) => {
    const { productId, tenantId, supplierId, idempotencyKey, refreshType = 'both' } = job.data;

    const adapter = getSupplierAdapter(supplierId);
    if (!adapter) {
      throw new Error(`Unknown supplier adapter: ${supplierId}`);
    }

    // Get current product data for change detection, plus the supplier-side
    // product id captured at import time (GC-206): `products.id` is an internal
    // UUID, but adapters resolve by their supplier identifier, persisted in
    // `identifiers.product_id` by persistImport.
    const currentProduct = await db.query(
      'SELECT supplier_price_cents, current_stock, identifiers FROM products WHERE id = $1',
      [productId],
    );

    const oldPrice = (currentProduct.rowCount ?? 0) > 0 ? currentProduct.rows[0].supplier_price_cents : null;
    const oldStock = (currentProduct.rowCount ?? 0) > 0 ? currentProduct.rows[0].current_stock : null;

    const identifiers = (currentProduct.rows[0]?.identifiers ?? null) as Record<string, unknown> | null;
    const supplierProductId =
      typeof identifiers?.product_id === 'string' && identifiers.product_id.length > 0
        ? identifiers.product_id
        : productId;
    const product = await adapter.fetchProduct(supplierProductId, tenantId);

    let persisted = true;
    let priceChanged = false;
    let stockChanged = false;

    try {
      await persistImport(product, { jobId: job.id, tenantId, idempotencyKey });

      // Log price change if different
      if (refreshType === 'price' || refreshType === 'both') {
        const priceHistoryId = await db.query(
          'SELECT products.log_price_change($1, $2, $3, $4, $5) as history_id',
          [productId, oldPrice, product.supplierPriceCents, 'scheduled', null],
        );
        priceChanged = (priceHistoryId.rowCount ?? 0) > 0 && priceHistoryId.rows[0].history_id !== null;
      }

      // Log stock change if different
      if (refreshType === 'stock' || refreshType === 'both') {
        const stockChangedResult = await db.query(
          'SELECT products.log_stock_change($1, $2, $3, $4, $5) as changed',
          [productId, oldStock, product.availability === 'in_stock' ? 100 : 0, 'scheduled', null],
        );
        stockChanged = (stockChangedResult.rowCount ?? 0) > 0 && stockChangedResult.rows[0].changed;
      }

      await db.query(
        `UPDATE products SET last_refreshed_at = now(), review_status = review_status
          WHERE id = $1`,
        [productId],
      );

      // Audit event for refresh
      await db.query(
        `INSERT INTO audit_events
           (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
         VALUES ($1, NULL, 'product.refreshed', 'products', $2, $3, now())`,
        [
          tenantId,
          productId,
          JSON.stringify({
            refreshType,
            priceChanged,
            stockChanged,
            oldPrice,
            newPrice: product.supplierPriceCents,
          }),
        ],
      );
    } catch (err) {
      persisted = false;
      console.error(`[Worker] Refresh persist failed for ${job.id}:`, (err as Error).message);
    }

    return { productId, persisted, priceChanged, stockChanged };
  },
  { connection: redis, concurrency: 5 },
);

refreshWorker.on('failed', (job, err) => {
  console.error(`[Worker] Refresh job ${job?.id} failed:`, err.message);
  if (job && job.attemptsMade >= (job.opts?.attempts ?? 3)) {
    void (async () => {
      const { tenantId, supplierId, productId } = job.data ?? {};
      try {
        await db.query(
          `INSERT INTO dead_letter_queue
             (tenant_id, queue, bull_job_id, payload, error, attempts, created_at)
           VALUES ($1, 'product.refresh', $2, $3, $4, $5, now())`,
          [tenantId, job.id, JSON.stringify({ supplierId, productId }), err.message, job.attemptsMade],
        );
      } catch (e) {
        console.error('[Worker] Could not write DLQ for refresh:', (e as Error).message);
      }
      await notify({
        tenantId: tenantId ?? null,
        alertType: 'job.failed_final',
        severity: 'critical',
        message: `Refresh job ${job.id} failed after ${job.attemptsMade} attempts; moved to DLQ`,
        payload: {
          queue: 'product.refresh',
          jobId: job.id,
          productId: productId ?? null,
          error: err.message,
          attempts: job.attemptsMade,
        },
      });
    })();
  }
});

// ─── Listing Submit Worker ───────────────────────────────────────────────────
// Stage 3: Processes listing submission to external marketplaces (e.g. eBay).
export async function processListingSubmitJob(job: Job) {
  const {
    listingId,
    tenantId,
    idempotencyKey,
    marketplace = 'ebay',
    category,
    condition,
    listingType,
    duration,
  } = job.data;

  if (marketplace !== 'ebay') {
    throw new Error(`Unsupported marketplace: ${marketplace}`);
  }

  // Fetch listing draft from database
  const listingResult = await db.query(
    `SELECT id, title, description, list_price_cents, currency, image_urls
     FROM listings
     WHERE id = $1 AND tenant_id = $2
     LIMIT 1`,
    [listingId, tenantId],
  );

  if ((listingResult.rowCount ?? 0) === 0) {
    throw new Error(`Listing not found: ${listingId}`);
  }

  const listingRow = listingResult.rows[0];
  const listingDraft = {
    title: listingRow.title,
    description: listingRow.description,
    listPriceCents: listingRow.list_price_cents,
    currency: listingRow.currency,
    imageUrls: listingRow.image_urls,
  };

  // Map to eBay format
  const ebayListing = mapListingDraftToEBayListing(listingDraft, {
    category,
    condition,
    listingType,
    duration,
  });

  // Validate eBay listing requirements
  const validation = validateEBayListing(ebayListing);
  if (!validation.valid) {
    throw new Error(`Listing validation failed: ${validation.errors.join(', ')}`);
  }

  // Resolve this tenant's eBay marketplace/policy IDs (#164, finding 12).
  // NULLs (or no connection row) fall back to the client defaults.
  const offerSettings = await withTenant(tenantId, async (client) => {
    const connRes = await client.query(
      `SELECT marketplace_id, fulfillment_policy_id, payment_policy_id, return_policy_id
       FROM marketplace_connections
       WHERE tenant_id = $1 AND marketplace = 'ebay' AND disabled_at IS NULL
       ORDER BY connected_at DESC
       LIMIT 1`,
      [tenantId],
    );
    const row = connRes.rows[0];
    return row
      ? {
          marketplaceId: row.marketplace_id,
          fulfillmentPolicyId: row.fulfillment_policy_id,
          paymentPolicyId: row.payment_policy_id,
          returnPolicyId: row.return_policy_id,
        }
      : undefined;
  });

  // Submit to eBay
  const ebayClient = getEBayClient();
  const ebayResponse = await ebayClient.addListing(ebayListing, offerSettings);

  // Update listing with eBay item ID and state
  await withTenant(tenantId, async (client) => {
    await client.query(
      `UPDATE listings
       SET marketplace_listing_id = $1,
           state = 'submitted',
           updated_at = now()
       WHERE id = $2`,
      [ebayResponse.itemId, listingId],
    );

    // Log submission
    await client.query(
      `INSERT INTO audit_events
         (tenant_id, user_id, action, entity_type, entity_id, metadata, created_at)
       VALUES ($1, NULL, 'listing.submitted', 'listings', $2, $3, now())`,
      [
        tenantId,
        listingId,
        JSON.stringify({
          marketplace: 'ebay',
          itemId: ebayResponse.itemId,
          viewItemURL: ebayResponse.viewItemURL,
        }),
      ],
    );

    if (idempotencyKey) {
      await client.query(
        `INSERT INTO jobs
           (id, tenant_id, type, payload, idempotency_key, status, attempts, last_error, created_at, completed_at)
         VALUES ($1, $2, 'listing.submit', $3, $4, 'completed', 0, NULL, now(), now())
         ON CONFLICT (idempotency_key) DO UPDATE
           SET status = 'completed', completed_at = now(), last_error = NULL`,
        [
          randomUUID(),
          tenantId,
          JSON.stringify({ jobId: job.id, listingId, marketplace }),
          idempotencyKey,
        ],
      );
    }
  });

  return { listingId, ebayItemId: ebayResponse.itemId, state: 'submitted' };
}

export async function handleListingSubmitFailure(job: Job | undefined, err: Error) {
  console.error(`[Worker] Listing submit job ${job?.id} failed:`, err.message);
  if (!job) return;

  const { tenantId, listingId, idempotencyKey } = job.data ?? {};

  if (idempotencyKey && tenantId) {
    try {
      await db.query(
        `INSERT INTO jobs
           (id, tenant_id, type, payload, idempotency_key, status, attempts, last_error, created_at, completed_at)
         VALUES ($1, $2, 'listing.submit', '{}', $3, 'failed', $4, $5, now(), now())
         ON CONFLICT (idempotency_key) DO UPDATE
           SET status = 'failed', last_error = $5, attempts = jobs.attempts + 1`,
        [randomUUID(), tenantId, idempotencyKey, job.attemptsMade ?? 0, err.message],
      );
    } catch {
      /* DB unavailable */
    }
  }

  const maxAttempts = job.opts?.attempts ?? 3;
  if (job.attemptsMade >= maxAttempts) {
    if (listingId && tenantId) {
      try {
        await db.query(
          `UPDATE listings SET state = 'failed', last_error = $1, updated_at = now() WHERE id = $2 AND tenant_id = $3`,
          [err.message, listingId, tenantId],
        );
      } catch (e) {
        console.error('[Worker] Could not update listing failure state:', (e as Error).message);
      }
    }

    try {
      await db.query(
        `INSERT INTO dead_letter_queue
           (tenant_id, queue, bull_job_id, payload, error, attempts, created_at)
         VALUES ($1, 'listing.submit', $2, $3, $4, $5, now())`,
        [
          tenantId ?? null,
          job.id,
          JSON.stringify(job.data ?? {}),
          err.message,
          job.attemptsMade,
        ],
      );
      console.warn(`[Worker] Listing submit job ${job.id} moved to dead-letter queue`);
    } catch (e) {
      console.error('[Worker] Could not write DLQ for listing submission:', (e as Error).message);
    }

    await notify({
      tenantId: tenantId ?? null,
      alertType: 'job.failed_final',
      severity: 'critical',
      message: `Listing submit job ${job.id} failed after ${job.attemptsMade} attempts; moved to DLQ`,
      payload: {
        queue: 'listing.submit',
        jobId: job.id,
        listingId: listingId ?? null,
        error: err.message,
        attempts: job.attemptsMade,
      },
    });
  }
}

export const listingWorker = new Worker(
  'listing.submit',
  processListingSubmitJob,
  { connection: redis, concurrency: 5 },
);

listingWorker.on('completed', (job) => {
  console.warn(`[Worker] Listing submit job ${job.id} completed`);
});

listingWorker.on('failed', (job, err) => {
  void handleListingSubmitFailure(job, err);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.warn('[Worker] Shutting down...');
  clearInterval(schedulerTimer);
  clearInterval(tokenRefreshTimer);
  await Promise.allSettled([importWorker.close(), refreshWorker.close(), listingWorker.close()]);
  process.exit(0);
});
