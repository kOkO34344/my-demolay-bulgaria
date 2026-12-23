-- The staging gate's probe leaves the migrations: production must not have it (scripts/production-gate.sql
-- checks that), and a migration runs everywhere. supabase/seeds/97_services.sql creates it now, next to the
-- message sink, so it exists only where the fictional seeds are loaded: local stacks, CI and staging.
drop function public.service_gate_probe(uuid);
