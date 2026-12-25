-- 0026_ebay_orders.sql
--
-- eBay account sync, step 3 (Docs/EBAY_ACCOUNT_SYNC_PLAN.md): the seller's
-- orders from the Fulfillment API, so GhostCart can show real sales and profit.
--
-- Privacy: only the buyer's country is kept. No buyer name, username or
-- address is stored, and the raw order is not saved.

CREATE TABLE IF NOT EXISTS ebay_orders (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id            TEXT NOT NULL,
  payment_status      TEXT,
  fulfillment_status  TEXT,
  cancelled           BOOLEAN NOT NULL DEFAULT false,
  buyer_country       CHAR(2),
  currency            CHAR(3) NOT NULL DEFAULT 'USD',
  items_cents         INTEGER NOT NULL DEFAULT 0,   -- item subtotal, before shipping and tax
  shipping_cents      INTEGER NOT NULL DEFAULT 0,   -- shipping the buyer paid
  tax_cents           INTEGER NOT NULL DEFAULT 0,   -- tax eBay collected (not seller income)
  fee_cents           INTEGER NOT NULL DEFAULT 0,   -- eBay's selling fees on the order
  refund_cents        INTEGER NOT NULL DEFAULT 0,
  total_cents         INTEGER NOT NULL DEFAULT 0,
  ordered_at          TIMESTAMPTZ NOT NULL,
  modified_at         TIMESTAMPTZ,
  synced_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ebay_orders_tenant_order_key UNIQUE (tenant_id, order_id)
);

CREATE INDEX IF NOT EXISTS ebay_orders_tenant_date_idx ON ebay_orders (tenant_id, ordered_at DESC);

CREATE TABLE IF NOT EXISTS ebay_order_lines (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id         TEXT NOT NULL,
  line_item_id     TEXT NOT NULL,
  item_id          TEXT,
  sku              TEXT,
  title            TEXT NOT NULL DEFAULT '',
  quantity         INTEGER NOT NULL DEFAULT 1,
  line_cents       INTEGER NOT NULL DEFAULT 0,      -- what the buyer paid for the item(s), before shipping and tax
  -- Supplier cost per unit, captured the first time we can work it out and
  -- then kept, so a later supplier price change doesn't rewrite past profit.
  unit_cost_cents  INTEGER,
  cost_source      TEXT CHECK (cost_source IS NULL OR cost_source IN ('product', 'variant')),
  CONSTRAINT ebay_order_lines_key UNIQUE (tenant_id, order_id, line_item_id),
  CONSTRAINT ebay_order_lines_order_fk FOREIGN KEY (tenant_id, order_id)
    REFERENCES ebay_orders (tenant_id, order_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ebay_order_lines_item_idx ON ebay_order_lines (tenant_id, item_id);

ALTER TABLE ebay_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE ebay_order_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ebay_orders_tenant_isolation ON ebay_orders;
CREATE POLICY ebay_orders_tenant_isolation ON ebay_orders
  FOR ALL USING (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid);

DROP POLICY IF EXISTS ebay_order_lines_tenant_isolation ON ebay_order_lines;
CREATE POLICY ebay_order_lines_tenant_isolation ON ebay_order_lines
  FOR ALL USING (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON ebay_orders, ebay_order_lines TO ghostcart_app;
