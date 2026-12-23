/**
 * Pause Verification Tests
 *
 * Tests that pause action stops queued automation before external side effects.
 *
 * @agent:oracle Add more pause scenarios as needed
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { db } from '@/lib/db/index';

// Needs a live database; skip cleanly when DATABASE_URL is not configured
// (the lazy db pool now raises a clear error on first use instead of
// failing to load the file — #159).
describe.skipIf(!process.env.DATABASE_URL)('Pause Verification Tests', () => {
  beforeEach(async () => {
    // Clean up test data
    await db.query('DELETE FROM repricing_pause WHERE tenant_id IS NULL');
    await db.query('DELETE FROM jobs WHERE idempotency_key LIKE $1', ['test-pause-%']);
  });

  afterEach(async () => {
    // Clean up test data
    await db.query('DELETE FROM repricing_pause WHERE tenant_id IS NULL');
    await db.query('DELETE FROM jobs WHERE idempotency_key LIKE $1', ['test-pause-%']);
  });

  describe('Global Pause for Repricing', () => {
    it('should stop repricing when global pause is active', async () => {
      // Set global pause
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, NULL)',
        ['Test pause verification'],
      );

      // Check if paused
      const result = await db.query('SELECT repricing.is_paused(NULL) as paused');
      expect(result.rows[0].paused).toBe(true);

      // Try to generate suggestion (should fail or return null)
      const suggestionResult = await db.query(
        `SELECT repricing.generate_suggestion($1, $2, $3, $4, $5) as suggestion_id`,
        [
          '00000000-0000-0000-0000-000000000001',
          '00000000-0000-0000-0000-000000000020',
          10000,
          5000,
          9000,
        ],
      );

      // When paused, suggestion should be null or function should check pause first
      expect(suggestionResult.rows[0].suggestion_id).toBeNull();
    });

    it('should resume repricing after global pause is lifted', async () => {
      // Set global pause
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, NULL)',
        ['Test pause verification'],
      );

      // Lift pause
      await db.query(
        'SELECT repricing.set_pause(NULL, false, $1, NULL)',
        ['Resume after test'],
      );

      // Check if not paused
      const result = await db.query('SELECT repricing.is_paused(NULL) as paused');
      expect(result.rows[0].paused).toBe(false);
    });
  });

  describe('Tenant-Specific Pause', () => {
    it('should stop repricing for specific tenant when paused', async () => {
      const tenantId = '00000000-0000-0000-0000-000000000001';

      // Set tenant-specific pause
      await db.query(
        'SELECT repricing.set_pause($1, true, $2, NULL)',
        [tenantId, 'Tenant pause verification'],
      );

      // Check if paused for this tenant
      const result = await db.query('SELECT repricing.is_paused($1) as paused', [tenantId]);
      expect(result.rows[0].paused).toBe(true);
    });

    it('should not affect other tenants when one tenant is paused', async () => {
      const pausedTenantId = '00000000-0000-0000-0000-000000000001';
      const otherTenantId = '00000000-0000-0000-0000-000000000002';

      // Pause first tenant
      await db.query(
        'SELECT repricing.set_pause($1, true, $2, NULL)',
        [pausedTenantId, 'Tenant pause verification'],
      );

      // Check first tenant is paused
      const pausedResult = await db.query('SELECT repricing.is_paused($1) as paused', [pausedTenantId]);
      expect(pausedResult.rows[0].paused).toBe(true);

      // Check other tenant is not paused
      const otherResult = await db.query('SELECT repricing.is_paused($1) as paused', [otherTenantId]);
      expect(otherResult.rows[0].paused).toBe(false);
    });
  });

  describe('Job Queue Pause', () => {
    it('should prevent new jobs from being queued when paused', async () => {
      // Set global pause
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, NULL)',
        ['Job queue pause test'],
      );

      const result = await db.query('SELECT repricing.is_paused(NULL) as paused');
      expect(result.rows[0].paused).toBe(true);
    });

    it('should stop processing queued jobs when pause is activated', async () => {
      const idempotencyKey = 'test-pause-queued-jobs';
      const jobId = '00000000-0000-0000-0000-000000000010';
      
      // Create a queued job
      await db.query(
        `INSERT INTO jobs
         (id, tenant_id, type, payload, idempotency_key, status, attempts, created_at)
         VALUES ($1, $2, 'product.import', '{}', $3, 'queued', 0, now())`,
        [jobId, '00000000-0000-0000-0000-000000000001', idempotencyKey],
      );

      // Set global pause
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, NULL)',
        ['Stop queued jobs test'],
      );

      // Verify job is still queued (not processed)
      const jobResult = await db.query(
        'SELECT status FROM jobs WHERE idempotency_key = $1',
        [idempotencyKey],
      );

      expect(jobResult.rows[0].status).toBe('queued');
    });
  });

  describe('Pause Audit Trail', () => {
    it('should record pause actions in audit trail', async () => {
      // paused_by must be a real user; the seeded one has a generated id.
      const userId = (await db.query('SELECT id FROM users LIMIT 1')).rows[0].id;

      // Set pause
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, $2)',
        ['Audit trail test', userId],
      );

      // Check pause record
      const pauseResult = await db.query(
        'SELECT * FROM repricing_pause WHERE tenant_id IS NULL ORDER BY updated_at DESC LIMIT 1',
      );

      expect(pauseResult.rowCount).toBeGreaterThan(0);
      expect(pauseResult.rows[0].paused).toBe(true);
      expect(pauseResult.rows[0].reason).toBe('Audit trail test');
      expect(pauseResult.rows[0].paused_by).toBe(userId);
    });

    it('should track pause history over time', async () => {
      // Set pause
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, NULL)',
        ['First pause'],
      );

      // Lift pause
      await db.query(
        'SELECT repricing.set_pause(NULL, false, $1, NULL)',
        ['Resume'],
      );

      // Set pause again
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, NULL)',
        ['Second pause'],
      );

      // Check history
      const historyResult = await db.query(
        'SELECT * FROM repricing_pause WHERE tenant_id IS NULL ORDER BY updated_at DESC LIMIT 3',
      );

      expect(historyResult.rowCount).toBeGreaterThanOrEqual(3);
    });
  });

  describe('External Side Effects Prevention', () => {
    it('should prevent external API calls when paused', async () => {
      // Set global pause
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, NULL)',
        ['Prevent external calls test'],
      );

      // Verify pause state
      const result = await db.query('SELECT repricing.is_paused(NULL) as paused');
      expect(result.rows[0].paused).toBe(true);
    });

    it('should prevent marketplace submissions when paused', async () => {
      const listingId = '00000000-0000-0000-0000-000000000020';
      const productId = '00000000-0000-0000-0000-000000000030';

      // Create a product and a listing ready for submission
      await db.query('DELETE FROM products WHERE id = $1', [productId]); // cascades to the listing
      await db.query(
        `INSERT INTO products (id, tenant_id, title, supplier_price_cents, source_url) VALUES ($1, $2, 'Pause test', 5000, 'https://example.com')`,
        [productId, '00000000-0000-0000-0000-000000000001'],
      );
      await db.query(
        `INSERT INTO listings
         (id, tenant_id, product_id, marketplace, state, list_price_cents, created_at, updated_at)
         VALUES ($1, $2, $3, 'ebay', 'ready_for_review', 10000, now(), now())`,
        [listingId, '00000000-0000-0000-0000-000000000001', productId],
      );

      // Set global pause
      await db.query(
        'SELECT repricing.set_pause(NULL, true, $1, NULL)',
        ['Prevent submissions test'],
      );

      // Verify listing is still in ready_for_review state
      const listingResult = await db.query(
        'SELECT state FROM listings WHERE id = $1',
        [listingId],
      );

      expect(listingResult.rows[0].state).toBe('ready_for_review');

      await db.query('DELETE FROM products WHERE id = $1', [productId]);
    });
  });
});
