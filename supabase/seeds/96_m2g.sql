-- M2g (band 96): test registrations only, no data. The service functions of band 96 for the lint allowlist and
-- the audited per-person usage reads for the audited-RPC meta-test (72_meta_audit.sql).
set local dm.seeding = 'on';

insert into tests.lint_allow (kind, name, domain, reason) values
  ('service_function', 'public.service_usage_record_session', 'usage', 'Called by the usage-session edge function with the verified user id and the client address.'),
  ('service_function', 'public.service_usage_geo_attribution_set', 'usage', 'Called by scripts/build-geo-db.mjs after loading the geo database.');

insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('usage_user_detail', 'usage.user_viewed', 'u-admin', '{"p_user": "uid:x-senior", "p_from": "2026-01-01", "p_to": "2026-01-31"}'),
  ('usage_recent_sessions', 'usage.user_viewed', 'u-admin', '{"p_limit": 10}');
