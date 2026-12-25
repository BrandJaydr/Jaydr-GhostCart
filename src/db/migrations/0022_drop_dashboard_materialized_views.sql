-- 0022_drop_dashboard_materialized_views.sql
--
-- 0013 created four cross-tenant materialized views plus refresh functions for
-- the dashboard. Nothing uses them any more: the dashboard reads live,
-- tenant-scoped queries through withTenant (src/lib/dashboard/summary.ts).
--
-- They were also a leak. Materialized views cannot carry row-level security,
-- and the app role had SELECT on them through default privileges, so any
-- workspace could read aggregate numbers for every other workspace.

DROP FUNCTION IF EXISTS dashboard.refresh_all();
DROP FUNCTION IF EXISTS public.refresh_all();
DROP FUNCTION IF EXISTS refresh_import_metrics();
DROP FUNCTION IF EXISTS refresh_listing_states();
DROP FUNCTION IF EXISTS refresh_job_failures();
DROP FUNCTION IF EXISTS refresh_margin_analysis();

DROP MATERIALIZED VIEW IF EXISTS dashboard_import_metrics;
DROP MATERIALIZED VIEW IF EXISTS dashboard_listing_states;
DROP MATERIALIZED VIEW IF EXISTS dashboard_job_failures;
DROP MATERIALIZED VIEW IF EXISTS dashboard_margin_analysis;

DROP SCHEMA IF EXISTS dashboard;
