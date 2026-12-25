-- 0021_app_role_schema_grants.sql
--
-- The application role (ghostcart_app) was granted access to tables in the
-- public schema only (0003). The `repricing` schema (wrapper functions, 0011)
-- and the `ai_insights` schema (AI cache/analysis tables, 0005) were never
-- granted, so a non-owner app login got "permission denied for schema" on
-- every repricing and AI-cache call. Every ai_insights table already has RLS
-- enabled with tenant policies, so granting table privileges keeps isolation.

GRANT USAGE ON SCHEMA repricing TO ghostcart_app;
GRANT USAGE ON SCHEMA ai_insights TO ghostcart_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ai_insights TO ghostcart_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ai_insights TO ghostcart_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA ai_insights
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ghostcart_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA ai_insights
  GRANT USAGE, SELECT ON SEQUENCES TO ghostcart_app;
