-- Accounts (M3.5): schema invariants, privileges and lint of this item's objects.
begin;
select plan(28);

create temp table acct_tables (name text);
insert into acct_tables values ('consent_documents'), ('invitations'), ('signup_drafts'), ('signup_requests'), ('onboarding_answers'), ('rate_limits');
create temp table acct_fns (sig text);
insert into acct_fns values
  ('public.signup_options()'), ('public.invitation_preview(text)'), ('public.signup_start(jsonb,text,bytea,bytea)'),
  ('public.signup_resend(uuid,bytea,bytea)'), ('public.signup_verify(uuid,bytea,bytea)'), ('public.signup_finalize(uuid,uuid)'),
  ('public.purge_expired_accounts_data()'), ('public.verification_list()'), ('public.verification_decide(uuid,text,text,uuid)'),
  ('public.invitation_create(jsonb,uuid)'), ('public.invitation_list(jsonb)'), ('public.invitation_revoke(uuid,uuid)'),
  ('public.invitation_resend(uuid,uuid)'), ('public.onboarding_mine()'), ('public.onboarding_submit(text[],text[],text[])'),
  ('public.onboarding_skip()'), ('public.onboarding_insights(uuid)'), ('public.consent_set(text,boolean,uuid)');

select is_empty($$ select name from acct_tables t join pg_class c on c.relname = t.name and c.relnamespace = 'public'::regnamespace
  where not (c.relrowsecurity and c.relforcerowsecurity) $$, 'every accounts table has RLS enabled and forced');
select is_empty($$ select t.name || ':' || p from acct_tables t, unnest(array['insert', 'update', 'delete', 'truncate']) p
  where has_table_privilege('authenticated', 'public.' || t.name, p) or has_table_privilege('anon', 'public.' || t.name, p) $$,
  'no accounts table has a write grant to anon or authenticated');
select is(has_column_privilege('authenticated', 'public.invitations', 'token_hash', 'select'), false, 'token_hash of invitations is not selectable');
select is(has_column_privilege('authenticated', 'public.invitations', 'create_request_id', 'select'), false, 'create_request_id is not selectable either');
select is(has_column_privilege('authenticated', 'public.invitations', 'email', 'select'), true, 'the other invitation columns are selectable (RLS filters the rows)');
select is_empty($$ select name from acct_tables where name in ('signup_drafts', 'signup_requests', 'rate_limits')
  and (has_table_privilege('authenticated', 'public.' || name, 'select') or has_table_privilege('anon', 'public.' || name, 'select')) $$,
  'drafts, requests and rate limits have no select grant for anon or authenticated');
select is(has_table_privilege('service_role', 'public.signup_drafts', 'select'), true, 'the edge function reads the bcrypt hash of a draft');
select is(has_table_privilege('service_role', 'public.signup_drafts', 'insert') or has_table_privilege('service_role', 'public.rate_limits', 'select'), false,
  'service_role writes drafts only through RPCs and has no access to rate_limits');
select is_empty($$ select name from acct_tables where name <> 'consent_documents' and has_table_privilege('anon', 'public.' || name, 'select') $$,
  'anon reads nothing but consent_documents');
select is((select count(*)::int from public.consent_documents where is_current), 3, 'one current version per consent kind');
select throws_ok($$ insert into public.consent_documents (kind, version, is_current) values ('privacy', '2027-01', true) $$, '23505', null, 'a second current version of a kind is refused');

-- functions
select is_empty($$ select sig from acct_fns f where has_function_privilege('public'::name, f.sig::regprocedure, 'execute') $$, 'no accounts function is executable by PUBLIC');
select is((select array_agg(sig order by sig) from acct_fns f where has_function_privilege('anon', f.sig::regprocedure, 'execute')),
  array['public.invitation_preview(text)', 'public.signup_options()'], 'anon executes only signup_options and invitation_preview');
select is((select array_agg(sig order by sig) from acct_fns f where has_function_privilege('service_role', f.sig::regprocedure, 'execute')
              and not has_function_privilege('authenticated', f.sig::regprocedure, 'execute')),
  array['public.purge_expired_accounts_data()', 'public.signup_finalize(uuid,uuid)', 'public.signup_resend(uuid,bytea,bytea)',
        'public.signup_start(jsonb,text,bytea,bytea)', 'public.signup_verify(uuid,bytea,bytea)'],
  'the service-only set is the five signup functions (equal to the service_function allow rows)');
select is((select array_agg(replace(name, 'public.', '') order by name) from tests.lint_allow where kind = 'service_function' and domain = 'accounts'),
  array['purge_expired_accounts_data', 'signup_finalize', 'signup_resend', 'signup_start', 'signup_verify'], 'the allow rows match');
select is_empty($$ select f.sig from acct_fns f join pg_proc p on p.oid = f.sig::regprocedure
  where p.prosecdef <> true or not coalesce(array_to_string(p.proconfig, ',') like '%search_path=""%', false) $$,
  'every accounts function is a definer function with search_path set to the empty path');
select is_empty($$ select f.sig from acct_fns f join pg_proc p on p.oid = f.sig::regprocedure
  where p.proargnames && array['p_uid', 'p_actor', 'p_caller', 'p_viewer', 'p_as_user', 'uid']
    and f.sig not in ('public.signup_finalize(uuid,uuid)') $$, 'no client function takes a caller uid');
select is((select array_agg(sig order by sig) from acct_fns f where has_function_privilege('authenticated', f.sig::regprocedure, 'execute')),
  (select array_agg(sig order by sig) from acct_fns where sig not in ('public.signup_start(jsonb,text,bytea,bytea)', 'public.signup_resend(uuid,bytea,bytea)',
    'public.signup_verify(uuid,bytea,bytea)', 'public.signup_finalize(uuid,uuid)', 'public.purge_expired_accounts_data()')),
  'authenticated executes every function except the five service-only ones');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'internal'::regnamespace
  and p.proname in ('activate_pending', 'suppress_insights', 'rate_limit_hit', 'hash_equals', 'accounts_age_problem', 'verification_row_json', 'invitation_json')
  and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute')) $$,
  'the internal helpers of this item (activate_pending included) have no grant');

-- audit registration
select is((select count(*)::int from internal.require_audit_registry where table_name in ('public.invitations'::regclass, 'public.signup_requests'::regclass)), 2,
  'invitations and signup_requests are guarded tables');
select is((select allowed_actions from internal.require_audit_registry where table_name = 'public.invitations'::regclass),
  array['invitation.created', 'invitation.revoked', 'invitation.resent', 'invitation.accepted'], 'invitations allow exactly its four actions');
select is((select count(*)::int from app.audit_actions where code in ('account.signup_submitted', 'account.approved', 'account.rejected', 'invitation.created',
  'invitation.revoked', 'invitation.resent', 'invitation.accepted', 'member.consent_changed')), 8, 'every accounts audit code is registered');

-- a direct insert into members outside an RPC fails at commit (acceptance 3)
create function pg_temp.commit_check(q text) returns text language plpgsql as $$
begin
  execute q;
  set constraints all immediate;
  set constraints all deferred;
  return 'ok';
exception when others then
  set constraints all deferred;
  return sqlerrm;
end $$;
select is(pg_temp.commit_check($$
  insert into auth.users (id, email) values ('70000000-0000-4000-8000-0000000000f1', 'direct@example.org');
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg, member_type, status, chapter_id)
  values ('70000000-0000-4000-8000-0000000000f1', 'direct.insert', 'D', 'Д', 'I', 'И', 'D I', 'Д И', 'active', 'pending', 'c0a00000-0000-4000-8000-000000000001') $$),
  'audit_missing', 'a direct insert into members outside an RPC fails with audit_missing');
select is(pg_temp.commit_check($$ insert into public.invitations (token_hash, email, first_name, last_name, member_type, chapter_id, invited_by, inviter_name, expires_at)
  values (sha256('x'), 'direct.inv@example.org', 'D', 'I', 'active', 'c0a00000-0000-4000-8000-000000000001', tests.uid('u-officer'), '{}', '2099-01-01') $$),
  'audit_missing', 'a direct insert into invitations fails with audit_missing');
select throws_ok($$ insert into public.invitations (token_hash, email, first_name, last_name, member_type, chapter_id, invited_by, inviter_name, expires_at, pre_approved)
  values (sha256('y'), 'direct.pre@example.org', 'D', 'I', 'active', 'c0a00000-0000-4000-8000-000000000001', tests.uid('u-officer'), '{}', '2099-01-01', true) $$,
  '23514', null, 'pre_approved without the required ID is refused by a check');
select throws_ok($$ insert into public.signup_drafts (member_type, first_name, last_name, birth_date, chapter_id, email, phone, password_hash, consents, email_code_hash, phone_code_hash, expires_at, last_sent_at)
  values ('parent', 'A', 'B', '1980-01-01', 'c0a00000-0000-4000-8000-000000000001', 'x@example.org', '+359000000999', '$2a$04$abc', '{"privacy":"1","terms":"1"}', '\x01', '\x02', '2099-01-01', '2026-01-01') $$,
  '23514', null, 'a parent draft needs the child DeM ID and no own DeM ID');
select throws_ok($$ insert into public.signup_drafts (member_type, first_name, last_name, birth_date, chapter_id, dem_id, email, phone, password_hash, consents, email_code_hash, phone_code_hash, expires_at, last_sent_at)
  values ('active', 'A', 'B', '2009-01-01', 'c0a00000-0000-4000-8000-000000000001', 'DEM-X-1', 'x@example.org', '+359000000999', 'plaintext-password', '{"privacy":"1","terms":"1"}', '\x01', '\x02', '2099-01-01', '2026-01-01') $$,
  '23514', null, 'a draft cannot hold a plaintext password (bcrypt hash only)');
select throws_ok($$ insert into public.onboarding_answers (user_id, member_type) values (tests.uid('u-par1'), 'parent') $$,
  '23505', null, 'duplicate onboarding row is refused (one per member)');

select * from finish();
rollback;
