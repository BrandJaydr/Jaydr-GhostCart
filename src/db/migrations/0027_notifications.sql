-- 0027_notifications.sql
--
-- Notification center (Docs/superpowers/specs/2026-12-21-notification-center-design.md):
-- an inbox per user, delivery preferences, browser push subscriptions, and
-- the bookkeeping the delivery job needs.
--
-- Privacy: notices never hold buyer names, addresses or message text.

CREATE TABLE IF NOT EXISTS notifications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type          TEXT NOT NULL CHECK (type IN ('order','message','sync','attention','price','system')),
  severity      TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','important')),
  source        TEXT NOT NULL CHECK (source IN ('ebay','aliexpress','whatsapp','ghostcart')),
  title         TEXT NOT NULL,
  body          TEXT,
  link          TEXT,
  group_key     TEXT,
  group_count   INTEGER NOT NULL DEFAULT 1,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at       TIMESTAMPTZ,
  dismissed_at  TIMESTAMPTZ,
  emailed_at    TIMESTAMPTZ,
  whatsapp_at   TIMESTAMPTZ,
  pushed_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS notifications_user_updated_idx ON notifications (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_group_idx
  ON notifications (user_id, group_key) WHERE read_at IS NULL AND group_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id               UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channels              JSONB NOT NULL DEFAULT '{}'::jsonb,
  email_enabled         BOOLEAN NOT NULL DEFAULT false,
  whatsapp_enabled      BOOLEAN NOT NULL DEFAULT false,
  whatsapp_number       TEXT,
  whatsapp_opted_in_at  TIMESTAMPTZ,
  prompt_state          TEXT NOT NULL DEFAULT 'unasked' CHECK (prompt_state IN ('unasked','snoozed','declined','done')),
  prompt_snoozed_until  TIMESTAMPTZ,
  prompt_declines       INTEGER NOT NULL DEFAULT 0,
  last_digest_at        TIMESTAMPTZ,
  last_whatsapp_at      TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint         TEXT NOT NULL UNIQUE,
  p256dh           TEXT NOT NULL,
  auth             TEXT NOT NULL,
  user_agent       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_success_at  TIMESTAMPTZ,
  failure_count    INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id);

-- eBay buyer messages already announced, so each is announced once.
CREATE TABLE IF NOT EXISTS ebay_messages_seen (
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  message_id  TEXT NOT NULL,
  seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, message_id)
);

-- "Active" detection: the browser's 30-second check updates this while the tab is visible.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

-- ── Row-Level Security ──────────────────────────────────────────────────────
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ebay_messages_seen ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['notifications','notification_prefs','push_subscriptions','ebay_messages_seen'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = t || '_all_tenant') THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''ghostcart.tenant_id'', true)::uuid) WITH CHECK (tenant_id = current_setting(''ghostcart.tenant_id'', true)::uuid)',
        t || '_all_tenant', t);
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON notifications, notification_prefs, push_subscriptions, ebay_messages_seen TO ghostcart_app;

-- ── Cross-workspace work list for the delivery job ──────────────────────────
-- The app role sees one workspace at a time, so the delivery job asks this
-- function which workspaces have something to do, then works on each inside
-- withTenant(). It returns ids only.
CREATE OR REPLACE FUNCTION notification_tenants_due()
RETURNS TABLE (tenant_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT n.tenant_id
    FROM notifications n
   WHERE (n.read_at IS NULL AND n.dismissed_at IS NULL AND n.emailed_at IS NULL
          AND n.updated_at < now() - interval '10 minutes')
      OR (n.read_at IS NOT NULL AND n.read_at < now() - interval '90 days')
  UNION
  SELECT t.id
    FROM tenants t
   WHERE t.created_at < now() - interval '1 day'
     AND NOT EXISTS (SELECT 1 FROM marketplace_connections c WHERE c.tenant_id = t.id AND c.marketplace = 'ebay')
     AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.tenant_id = t.id AND n.group_key = 'nudge-connect-ebay');
$$;

REVOKE ALL ON FUNCTION notification_tenants_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification_tenants_due() TO ghostcart_app;
