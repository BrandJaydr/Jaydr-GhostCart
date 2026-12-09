-- ─────────────────────────────────────────────────────────────────────────────
-- Jaydr GhostCart — Migration 0017: Per-tenant eBay offer settings
-- Issue: #164 (Pass 1 finding 12)
--
-- marketplace_connections.marketplace stores the marketplace name (e.g.
-- 'ebay'); it cannot carry the eBay marketplace ID (e.g. EBAY_GB) or the
-- tenant's listing policy IDs, so offers previously hardcoded EBAY_US and
-- 'default' policies. Nullable: NULL keeps the client-side defaults.
-- Written via PUT /api/ebay/settings (session-bound, tenant-scoped );
-- the eBay OAuth authorize upsert intentionally leaves these untouched.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE marketplace_connections
ADD COLUMN IF NOT EXISTS marketplace_id TEXT,
ADD COLUMN IF NOT EXISTS fulfillment_policy_id TEXT,
ADD COLUMN IF NOT EXISTS payment_policy_id TEXT,
ADD COLUMN IF NOT EXISTS return_policy_id TEXT;
