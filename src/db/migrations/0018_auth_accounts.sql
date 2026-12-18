-- ─────────────────────────────────────────────────────────────────────────────
-- Jaydr GhostCart — Migration 0018: Database-backed accounts
--
-- Replaces the development-only credentials stub with real accounts:
--   • users.display_name for the signed-in user's name in the UI
--   • global case-insensitive email uniqueness (sign-in is by email alone)
--   • SECURITY DEFINER helpers for the three auth operations that must run
--     before a tenant is known (lookup by email, register, touch last_login).
--     They run as the migration owner, so they work whether or not the app's
--     database role is subject to RLS, and they expose only these operations.
-- Non-destructive and idempotent.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

-- Look up one account by email for sign-in.
CREATE OR REPLACE FUNCTION auth_find_user(p_email TEXT)
RETURNS TABLE (
  id UUID,
  tenant_id UUID,
  email TEXT,
  hashed_password TEXT,
  role TEXT,
  display_name TEXT,
  tenant_name TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id, u.tenant_id, u.email, u.hashed_password, u.role, u.display_name, t.name
    FROM users u
    JOIN tenants t ON t.id = u.tenant_id
   WHERE lower(u.email) = lower(p_email)
     AND t.suspended_at IS NULL
   LIMIT 1;
$$;

-- Create a workspace (tenant) with its owner and the default suppliers.
-- Raises unique_violation (23505) if the email is already registered.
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
         (v_tenant, 'csv', 'CSV Feed', '{}'::jsonb);

  RETURN QUERY SELECT v_user, v_tenant;
END;
$$;

-- Set (or reset) the password of an existing account. Used by the
-- create-user script and future password-reset flows.
CREATE OR REPLACE FUNCTION auth_set_password(p_email TEXT, p_hashed_password TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE users SET hashed_password = p_hashed_password WHERE lower(email) = lower(p_email);
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION auth_touch_login(p_user_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE users SET last_login = now() WHERE id = p_user_id;
$$;

-- Only the application should call these.
REVOKE ALL ON FUNCTION auth_find_user(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_register(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_set_password(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_touch_login(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_find_user(TEXT) TO ghostcart_app;
GRANT EXECUTE ON FUNCTION auth_register(TEXT, TEXT, TEXT, TEXT) TO ghostcart_app;
GRANT EXECUTE ON FUNCTION auth_set_password(TEXT, TEXT) TO ghostcart_app;
GRANT EXECUTE ON FUNCTION auth_touch_login(UUID) TO ghostcart_app;

-- The dev tenant gets the same default supplier set as signed-up workspaces.
INSERT INTO suppliers (tenant_id, adapter_id, name, config)
SELECT id, 'csv', 'CSV Feed', '{}'::jsonb
  FROM tenants
 WHERE id = '00000000-0000-0000-0000-000000000001'
   AND NOT EXISTS (
     SELECT 1 FROM suppliers s
      WHERE s.tenant_id = '00000000-0000-0000-0000-000000000001' AND s.adapter_id = 'csv'
   );
