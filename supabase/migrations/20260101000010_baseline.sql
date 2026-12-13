-- Baseline: the only migration that creates extensions, schemas and default privileges.
-- No other migration contains `create extension` (a grep guard in scripts/check-migrations.sh enforces it).
-- Types and operator classes elsewhere are schema-qualified (extensions.citext, extensions.gin_trgm_ops).

create extension if not exists citext   with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm  with schema extensions;

create schema app;
create schema internal;
revoke all on schema app, internal from public, anon;
grant usage on schema app to authenticated;

-- Default privileges: only for the role that runs migrations (postgres).
-- We do NOT alter supabase_admin defaults (not permitted for postgres on hosted Supabase);
-- the privilege lint (supabase/tests/database/10_privileges.sql) is the authoritative guard.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
-- GLOBAL form: the implicit PUBLIC EXECUTE default on functions is global, not per schema.
alter default privileges for role postgres revoke execute on functions from public, anon, authenticated;
revoke create on schema public from public, anon, authenticated;
