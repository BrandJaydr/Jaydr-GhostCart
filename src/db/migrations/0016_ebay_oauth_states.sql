-- ─────────────────────────────────────────────────────────────────────────────
-- 0016_ebay_oauth_states.sql — eBay OAuth state storage (Pass 1 finding 1)
-- Short-lived, single-use CSRF state values for the eBay authorization flow.
-- The callback must match the returned state against the stored row before any
-- token exchange. Rows are deleted as soon as a code is exchanged.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS ebay_oauth_states (
  state       TEXT PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Session user that started the flow. TEXT because the current credentials
  -- provider issues static ids (see auth config); move to a users FK with #160.
  user_id     TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ebay_oauth_states_tenant_created_idx
  ON ebay_oauth_states (tenant_id, created_at DESC);

ALTER TABLE ebay_oauth_states ENABLE ROW LEVEL SECURITY;

CREATE POLICY ebay_oauth_states_tenant_isolation ON ebay_oauth_states
  FOR ALL USING (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid);
