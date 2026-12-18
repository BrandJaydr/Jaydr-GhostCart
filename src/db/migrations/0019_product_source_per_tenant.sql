-- ─────────────────────────────────────────────────────────────────────────────
-- Jaydr GhostCart — Migration 0019: per-tenant product source uniqueness
--
-- 0004 made products.source_url unique across ALL tenants, so a second
-- workspace importing the same supplier URL hit the first workspace's row
-- (ON CONFLICT updated another tenant's product). Duplicate detection is a
-- per-tenant rule: scope the constraint to (tenant_id, source_url).
-- Non-destructive and idempotent.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_source_url_unique;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_tenant_source_url_key') THEN
    ALTER TABLE products
      ADD CONSTRAINT products_tenant_source_url_key UNIQUE (tenant_id, source_url);
  END IF;
END $$;
