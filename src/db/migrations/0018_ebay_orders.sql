-- ─────────────────────────────────────────────────────────────────────────────
-- Jaydr GhostCart — Migration 0018: eBay paid orders (GC-206 slice 1, #180)
--
-- Read-only paid-order detection via the eBay Fulfillment API
-- (sell.fulfillment scope, already requested by the OAuth flow).
-- One row per (tenant, eBay order): the UNIQUE constraint is the
-- idempotency key, so re-running "Sync now" upserts instead of
-- duplicating. Raw payloads are kept in `raw` for slice-2 comparisons.
-- Tenant isolation follows the 0003 pattern (ghostcart.tenant_id GUC).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS ebay_orders (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  marketplace               TEXT NOT NULL DEFAULT 'ebay',
  ebay_order_id             TEXT NOT NULL,
  fulfillment_status        TEXT,
  payment_status            TEXT,
  item_title                TEXT,
  item_sku                  TEXT,
  ebay_listing_id           TEXT,
  -- Per-line-item [{title, sku, ebayListingId, quantity}]: item_title and
  -- quantity above are first-item/summed compat fields and must not be
  -- rendered as a pair on multi-item orders.
  line_items                JSONB NOT NULL DEFAULT '[]'::jsonb,
  quantity                  INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  total_value               NUMERIC(12, 2),
  currency                  TEXT,
  placed_at                 TIMESTAMPTZ,
  paid_at                   TIMESTAMPTZ,
  ship_by_at                TIMESTAMPTZ,
  raw                       JSONB NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ebay_orders_tenant_order_key UNIQUE (tenant_id, ebay_order_id)
);

CREATE INDEX IF NOT EXISTS ebay_orders_tenant_placed_idx
  ON ebay_orders (tenant_id, placed_at DESC NULLS LAST);

ALTER TABLE ebay_orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY ebay_orders_all_tenant ON ebay_orders
  USING (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid);
