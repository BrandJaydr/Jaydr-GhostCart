-- 0023_product_variants.sql
--
-- Product variations (colour, size, …) imported from suppliers. Until now
-- variations only survived inside product_sources.raw_source_metadata.
-- A product with no rows here is a single-variation product.

CREATE TABLE IF NOT EXISTS product_variants (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id    UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL DEFAULT 0,
  sku           TEXT NOT NULL,
  options       JSONB NOT NULL DEFAULT '{}'::jsonb,
  price_cents   INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  currency      CHAR(3) NOT NULL DEFAULT 'USD',
  stock         INTEGER,
  image_url     TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT product_variants_product_sku_key UNIQUE (product_id, sku)
);

CREATE INDEX IF NOT EXISTS product_variants_tenant_product_idx
  ON product_variants (tenant_id, product_id, position);

ALTER TABLE product_variants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_variants_tenant_isolation ON product_variants;
CREATE POLICY product_variants_tenant_isolation ON product_variants
  FOR ALL USING (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON product_variants TO ghostcart_app;

-- Every workspace gets an AliExpress supplier row so imports link to it
-- (product_sources). Existing workspaces are backfilled here.
INSERT INTO suppliers (tenant_id, adapter_id, name, config)
SELECT t.id, 'aliexpress', 'AliExpress', '{}'::jsonb
FROM tenants t
ON CONFLICT (tenant_id, adapter_id) DO NOTHING;

CREATE OR REPLACE FUNCTION auth_register(
  p_email TEXT,
  p_hashed_password TEXT,
  p_display_name TEXT,
  p_workspace_name TEXT
)
RETURNS TABLE (user_id UUID, tenant_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant UUID;
  v_user UUID;
BEGIN
  INSERT INTO tenants (name, billing_plan, settings)
  VALUES (p_workspace_name, 'pilot', '{"source":"signup"}'::jsonb)
  RETURNING id INTO v_tenant;

  INSERT INTO users (tenant_id, email, role, hashed_password, display_name)
  VALUES (v_tenant, lower(p_email), 'owner', p_hashed_password, p_display_name)
  RETURNING id INTO v_user;

  -- Default suppliers so imports link to a suppliers row (product_sources).
  INSERT INTO suppliers (tenant_id, adapter_id, name, config)
  VALUES (v_tenant, 'mock', 'Demo Supplier', '{"fixture":true}'::jsonb),
         (v_tenant, 'csv', 'CSV Feed', '{}'::jsonb),
         (v_tenant, 'aliexpress', 'AliExpress', '{}'::jsonb);

  RETURN QUERY SELECT v_user, v_tenant;
END;
$$;
