-- 0024_listing_fields.sql
--
-- eBay listing fields, Phase 1 (Docs/EBAY_LISTING_FIELDS_PLAN.md).
-- Columns for what every eBay listing needs; item specifics stay in
-- listing_drafts.attributes->'itemSpecifics' because their names depend on
-- the category. A workspace's defaults pre-fill every new draft.

ALTER TABLE listing_drafts
  ADD COLUMN IF NOT EXISTS sku                  TEXT,
  ADD COLUMN IF NOT EXISTS category_id          TEXT,
  ADD COLUMN IF NOT EXISTS condition_id         INTEGER,
  ADD COLUMN IF NOT EXISTS condition_note       TEXT,
  ADD COLUMN IF NOT EXISTS quantity             INTEGER,
  ADD COLUMN IF NOT EXISTS format               TEXT NOT NULL DEFAULT 'FixedPrice',
  ADD COLUMN IF NOT EXISTS duration             TEXT NOT NULL DEFAULT 'GTC',
  ADD COLUMN IF NOT EXISTS best_offer_enabled   BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS best_offer_min_cents INTEGER,
  ADD COLUMN IF NOT EXISTS shipping_policy      TEXT,
  ADD COLUMN IF NOT EXISTS return_policy        TEXT,
  ADD COLUMN IF NOT EXISTS payment_policy       TEXT,
  ADD COLUMN IF NOT EXISTS handling_days        INTEGER,
  ADD COLUMN IF NOT EXISTS location_postcode    TEXT,
  ADD COLUMN IF NOT EXISTS location_country     CHAR(2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'listing_drafts_fields_check') THEN
    ALTER TABLE listing_drafts ADD CONSTRAINT listing_drafts_fields_check CHECK (
      (quantity IS NULL OR quantity >= 0)
      AND (handling_days IS NULL OR handling_days BETWEEN 0 AND 30)
      AND (best_offer_min_cents IS NULL OR best_offer_min_cents >= 0)
      AND format IN ('FixedPrice', 'Auction')
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS tenant_listing_defaults (
  tenant_id          UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  category_id        TEXT,
  condition_id       INTEGER,
  quantity           INTEGER CHECK (quantity IS NULL OR quantity >= 0),
  best_offer_enabled BOOLEAN NOT NULL DEFAULT false,
  shipping_policy    TEXT,
  return_policy      TEXT,
  payment_policy     TEXT,
  handling_days      INTEGER CHECK (handling_days IS NULL OR handling_days BETWEEN 0 AND 30),
  location_postcode  TEXT,
  location_country   CHAR(2),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tenant_listing_defaults ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_listing_defaults_tenant_isolation ON tenant_listing_defaults;
CREATE POLICY tenant_listing_defaults_tenant_isolation ON tenant_listing_defaults
  FOR ALL USING (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_listing_defaults TO ghostcart_app;
