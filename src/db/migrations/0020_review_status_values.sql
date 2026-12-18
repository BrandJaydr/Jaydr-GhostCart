-- ─────────────────────────────────────────────────────────────────────────────
-- Jaydr GhostCart — Migration 0020: reconcile products.review_status values
--
-- 0005 created products.review_status as TEXT with CHECK ('needs_review',
-- 'ready'). 0014 meant to switch to ('pending_review','approved','rejected')
-- but its ADD COLUMN IF NOT EXISTS was a no-op because the column already
-- existed, so the old CHECK stayed — and every import (which writes
-- 'pending_review') failed against a real database. Align the column with
-- the values the application and set_product_review_status() use.
-- Non-destructive and idempotent.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_review_status_check;

UPDATE products SET review_status = 'pending_review' WHERE review_status = 'needs_review';
UPDATE products SET review_status = 'approved' WHERE review_status = 'ready';

ALTER TABLE products ALTER COLUMN review_status SET DEFAULT 'pending_review';

ALTER TABLE products ADD CONSTRAINT products_review_status_check
  CHECK (review_status IN ('pending_review', 'approved', 'rejected'));
