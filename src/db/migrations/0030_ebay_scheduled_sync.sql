-- Scheduled eBay syncs (Docs/superpowers/specs/2026-12-22-ebay-scheduled-sync-design.md).
--
-- The schedule lives in polling_state as two rows per seller, 'sync_light' (orders and
-- buyer messages) and 'sync_full' (listings too). The existing 'orders' and 'messages'
-- rows are read cursors and are not part of the schedule.
ALTER TABLE polling_state
  ADD COLUMN IF NOT EXISTS failures INTEGER NOT NULL DEFAULT 0;

-- Which listings a "Needs attention" rule has already announced, so each is news once.
CREATE TABLE IF NOT EXISTS ebay_attention (
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_id       TEXT NOT NULL,
  rule          TEXT NOT NULL CHECK (rule IN ('watched', 'selling_fast')),
  announced_at  TIMESTAMPTZ NOT NULL,
  -- Set when the listing stops meeting the rule: meeting it again is news again.
  cleared_at    TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, rule, item_id)
);

ALTER TABLE ebay_attention ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ebay_attention_tenant_isolation ON ebay_attention;
CREATE POLICY ebay_attention_tenant_isolation ON ebay_attention
  FOR ALL USING (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('ghostcart.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON ebay_attention TO ghostcart_app;

-- The app role sees one workspace at a time, so the runner asks this function whose
-- sync is due, then works on each inside withTenant(). It returns ids only, the longest
-- overdue first. The two minutes of grace match GRACE_MS in src/lib/ebay/schedule.ts.
CREATE OR REPLACE FUNCTION ebay_sync_tenants_due()
RETURNS TABLE (tenant_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.tenant_id
    FROM marketplace_connections c
    LEFT JOIN polling_state s
      ON s.tenant_id = c.tenant_id AND s.marketplace = 'ebay' AND s.resource_type = 'sync_light'
   WHERE c.marketplace = 'ebay'
     AND c.disabled_at IS NULL
     AND NOT c.needs_reconnect
     AND c.access_token IS NOT NULL
     AND (s.id IS NULL OR s.next_poll_at <= now() + interval '2 minutes')
   GROUP BY c.tenant_id
   ORDER BY min(s.next_poll_at) NULLS FIRST;
$$;

REVOKE ALL ON FUNCTION ebay_sync_tenants_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ebay_sync_tenants_due() TO ghostcart_app;
