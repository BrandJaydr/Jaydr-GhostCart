-- Tightens notification_tenants_due() (created in 0027) so the delivery job only wakes
-- workspaces that have real work:
--   * waiting notices count only when their user turned on email or WhatsApp and the
--     notice has not yet gone out on that channel (a workspace nobody opted in for is skipped);
--   * the Connect-eBay nudge is never purged (it is the record that the nudge was shown), so a
--     read one must not make its workspace "due for retention" forever.
CREATE OR REPLACE FUNCTION notification_tenants_due()
RETURNS TABLE (tenant_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT n.tenant_id
    FROM notifications n
    JOIN notification_prefs p ON p.user_id = n.user_id
   WHERE n.read_at IS NULL AND n.dismissed_at IS NULL
     AND n.updated_at < now() - interval '10 minutes'
     AND ((p.email_enabled AND n.emailed_at IS NULL) OR (p.whatsapp_enabled AND n.whatsapp_at IS NULL))
  UNION
  SELECT n.tenant_id
    FROM notifications n
   WHERE n.read_at IS NOT NULL AND n.read_at < now() - interval '90 days'
     AND n.group_key IS DISTINCT FROM 'nudge-connect-ebay'
  UNION
  SELECT t.id
    FROM tenants t
   WHERE t.created_at < now() - interval '1 day'
     AND NOT EXISTS (SELECT 1 FROM marketplace_connections c WHERE c.tenant_id = t.id AND c.marketplace = 'ebay')
     AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.tenant_id = t.id AND n.group_key = 'nudge-connect-ebay');
$$;

REVOKE ALL ON FUNCTION notification_tenants_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification_tenants_due() TO ghostcart_app;
