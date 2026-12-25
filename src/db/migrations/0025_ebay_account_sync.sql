-- 0025_ebay_account_sync.sql
--
-- eBay account sync, step 1 (Docs/EBAY_ACCOUNT_SYNC_PLAN.md): the seller's
-- listings as eBay reports them (active, sold, unsold), with watchers.
-- Traffic and orders get their own tables in later migrations.

CREATE TABLE IF NOT EXISTS ebay_listings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_id             TEXT NOT NULL,
  sku                 TEXT,
  title               TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'sold', 'unsold', 'ended')),
  listing_type        TEXT,
  view_url            TEXT,
  image_url           TEXT,
  price_cents         INTEGER,
  currency            CHAR(3) NOT NULL DEFAULT 'USD',
  quantity_available  INTEGER,
  quantity_sold       INTEGER NOT NULL DEFAULT 0,
  watch_count         INTEGER NOT NULL DEFAULT 0,
  bid_count           INTEGER NOT NULL DEFAULT 0,
  best_offer_count    INTEGER NOT NULL DEFAULT 0,
  start_time          TIMESTAMPTZ,
  end_time            TIMESTAMPTZ,
  listing_draft_id    UUID REFERENCES listing_drafts(id) ON DELETE SET NULL,
  raw                 JSONB,
  synced_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ebay_listings_tenant_item_key UNIQUE (tenant_id, item_id)
);

CREATE INDEX IF NOT EXISTS ebay_listings_tenant_status_idx
  ON ebay_listings (tenant_id, status, watch_count DESC);
CREATE INDEX IF NOT EXISTS ebay_listings_draft_idx
  ON ebay_listings (listing_draft_id) WHERE listing_draft_id IS NOT NULL;

ALTER TABLE ebay_listings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ebay_listings_tenant_isolation ON ebay_listings;
CREATE POLICY ebay_listings_tenant_isolation ON ebay_listings
  FOR ALL USING (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON ebay_listings TO ghostcart_app;

-- Sync status lives on the connection so the page can say "last synced 12
-- minutes ago" or "reconnect eBay" without a separate table.
ALTER TABLE marketplace_connections
  ADD COLUMN IF NOT EXISTS last_sync_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_sync_error TEXT,
  ADD COLUMN IF NOT EXISTS needs_reconnect BOOLEAN NOT NULL DEFAULT false;
