-- pgTAP helpers and lint allowlists. A SEED, never a migration: production gets migrations only.
-- Harness rule: assertions (is, ok, throws_ok, is_empty) always run as the session owner. Code under
-- test runs as a persona only through tests.rows_as / tests.throws_code, or through tests.as_user
-- immediately followed by a single statement and tests.reset(). SET ROLE cannot run inside a
-- SECURITY DEFINER function, so these helpers are invoker functions called by the session owner.
set local dm.seeding = 'on';

create schema tests;

-- md5('dm:' || p)::uuid: the same value gen-db.ts computes for the persona fixtures.
create function tests.uid(p text) returns uuid language sql immutable as $$
  select md5('dm:' || p)::uuid
$$;

create function tests.reset() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
end $$;

create function tests.as_user(p text) returns void language plpgsql as $$
begin
  -- dm.test_aal (tests.set_aal) adds the GoTrue assurance claim `aal` to every persona session; unset = no claim.
  perform set_config('request.jwt.claims',
    (jsonb_build_object('sub', tests.uid(p), 'role', 'authenticated', 'aud', 'authenticated')
      || case when coalesce(current_setting('dm.test_aal', true), '') <> ''
              then jsonb_build_object('aal', current_setting('dm.test_aal', true)) else '{}'::jsonb end)::text, true);
  perform set_config('request.jwt.claim.sub', tests.uid(p)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
end $$;

-- Transaction-local assurance level of the persona sessions that follow: 'aal1', 'aal2' or '' (no claim).
create function tests.set_aal(a text) returns void language plpgsql as $$
begin
  perform set_config('dm.test_aal', coalesce(a, ''), true);
end $$;

create function tests.as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  set local role anon;
end $$;

create function tests.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  set local role service_role;
end $$;

-- 'anon' and 'service' are pseudo personas for the pgTAP helpers below.
create function tests.as_persona(p text) returns void language plpgsql as $$
begin
  if p = 'anon' then
    perform tests.as_anon();
  elsif p = 'service' then
    perform tests.as_service();
  else
    perform tests.as_user(p);
  end if;
end $$;

-- Transaction-local test clock (honoured by internal.now() only because env=test exists).
create function tests.set_now(ts timestamptz) returns void language plpgsql as $$
begin
  perform set_config('dm.test_now', ts::text, true);
end $$;

-- Runs a query as the persona and returns its rows as a jsonb array; restores the role on exit.
create function tests.rows_as(p text, q text) returns jsonb language plpgsql as $$
declare
  r jsonb;
begin
  perform tests.as_persona(p);
  begin
    execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from (%s) t', q) into r;
  exception when others then
    perform tests.reset();
    raise;
  end;
  perform tests.reset();
  return r;
end $$;

-- Runs a statement as the persona; true when it raises SQLSTATE `code` (and message `key`, if given).
create function tests.throws_code(p text, q text, code text, key text default null) returns boolean language plpgsql as $$
declare
  v_state text;
  v_msg text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state = code and (key is null or v_msg = key);
  end;
  perform tests.reset();
  return false;
end $$;

-- The plan (EXPLAIN, costs off) of a query as the persona, as one text. Policy helpers that are
-- InitPlans show up as "(InitPlan n).col1"; a per-row call would show the function name.
create function tests.explain_as(p text, q text) returns text language plpgsql as $$
declare
  v_out text := '';
  v_line text;
begin
  perform tests.as_persona(p);
  begin
    for v_line in execute 'explain (costs off) ' || q loop
      v_out := v_out || v_line || E'\n';
    end loop;
  exception when others then
    perform tests.reset();
    raise;
  end;
  perform tests.reset();
  return v_out;
end $$;

-- Sorted key set of a jsonb object (shape assertions).
create function tests.keys(j jsonb) returns text[] language sql immutable as $$
  select array_agg(k order by k) from jsonb_object_keys(j) k
$$;

-- Writes notification_prefs for a persona: {"digest":"daily","categories":{"events":{"inApp":false,"email":true}}}.
-- Missing categories keep their defaults.
create function tests.set_prefs(p text, prefs jsonb) returns void language plpgsql as $$
declare
  v_cats jsonb := (internal.default_notification_prefs()) -> 'categories';
  k text;
begin
  for k in select jsonb_object_keys(coalesce(prefs -> 'categories', '{}'::jsonb)) loop
    v_cats := jsonb_set(v_cats, array[k], (v_cats -> k) || (prefs -> 'categories' -> k));
  end loop;
  insert into public.notification_prefs (user_id, categories, digest)
  values (tests.uid(p), v_cats, coalesce(prefs ->> 'digest', 'off'))
  on conflict (user_id) do update set categories = excluded.categories, digest = excluded.digest;
end $$;

-- True when the user holds a notification whose message key is `key` (title key `key.title` or `key`).
create function tests.notified(u uuid, key text) returns boolean language sql stable as $$
  select exists (select 1 from public.notifications n
                  where n.user_id = u and (n.title ->> 'key' = key || '.title' or n.title ->> 'key' = key))
$$;

-- Audited-RPC registry: one row per audited RPC. Every item's seed fills it; 72_meta_audit.sql calls
-- each as its persona (args: parameter name -> value; "uid:<persona>" values become tests.uid(...)) and
-- asserts exactly one new audit_log row with that action.
create table tests.audited_rpcs (
  rpc     text primary key,
  action  text not null,
  persona text not null,
  args    jsonb not null default '{}'
);

-- Lint allowlists are data. kind in anon_object, anon_function, service_function, policy_helper,
-- per_row_policy_helper, using_true, direct_write; domain and reason are mandatory.
create table tests.lint_allow (
  kind   text not null check (kind in ('anon_object', 'anon_function', 'service_function', 'policy_helper',
                                        'per_row_policy_helper', 'using_true', 'direct_write')),
  name   text not null,
  domain text not null check (char_length(domain) > 0),
  reason text not null check (char_length(reason) > 0),
  primary key (kind, name)
);

insert into tests.lint_allow (kind, name, domain, reason) values
  ('using_true', 'public.chapters', 'foundation', 'Chapter names are readable by every authenticated member; meeting details live in chapter_details.'),
  ('anon_object', 'public.public_chapters', 'foundation', 'Public website: active chapters, public columns only.'),
  ('policy_helper', 'app.chapters_for', 'foundation', 'Set-based, evaluated once per statement as an InitPlan.'),
  ('policy_helper', 'app.holds_all_chapters', 'foundation', 'Row-independent, evaluated once per statement.'),
  ('policy_helper', 'app.holds_national', 'foundation', 'Row-independent, evaluated once per statement.'),
  ('policy_helper', 'app.can_anywhere', 'foundation', 'Row-independent, evaluated once per statement.'),
  ('policy_helper', 'app.is_active', 'foundation', 'Row-independent, evaluated once per statement.'),
  ('policy_helper', 'app.avatar_can_read', 'foundation', 'Storage policy: evaluated per object name on a small bucket.');

insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('set_member_status', 'member.status_changed', 'u-officer',
   '{"p_user_id":"uid:u-s08","p_to":"suspended","p_reason":"Registry meta-test"}'),
  ('update_own_profile', 'member.profile_updated', 'u-member',
   '{"p_changes":{"bio":"Registry meta-test"}}'),
  ('create_chapter', 'chapter.created', 'u-admin',
   '{"p_input":{"slug":"meta-test","name":{"en":"Meta test","bg":"Мета тест"},"city":{"en":"Sofia","bg":"София"},"description":{"en":"","bg":""},"foundedAt":null,"meeting":{"schedule":{"en":"Weekly","bg":"Седмично"},"venue":{"en":"Hall","bg":"Зала"},"address":{"en":"","bg":""},"notes":null},"status":"active","imageUrl":null}}'),
  ('update_chapter', 'chapter.updated', 'u-admin',
   '{"p_chapter_id":"c0a00000-0000-4000-8000-000000000004","p_input":{"slug":"sv-anastasia","name":{"en":"Sveta Anastasia Chapter","bg":"Обител „Св. Анастасия“"},"city":{"en":"Burgas","bg":"Бургас"},"description":{"en":"Meta test","bg":"Мета тест"},"foundedAt":"2022-05-15","meeting":{"schedule":{"en":"Weekly","bg":"Седмично"},"venue":{"en":"Hall","bg":"Зала"},"address":{"en":"","bg":""},"notes":null},"status":"active","imageUrl":null}}');

grant usage on schema tests to authenticated, anon, service_role;
grant execute on all functions in schema tests to authenticated, anon, service_role;

