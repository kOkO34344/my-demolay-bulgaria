-- Errors, clock and small helpers. Everything here is owned by the foundation.
--
-- Error codes (PostgREST maps PTxxx to HTTP xxx). `message` is an i18n key, `detail` optional JSON
-- {"field":..,"params":{..}} and `hint` the machine reason. Never put member data in a message.
--   PT401 raise_unauthorized  PT403 raise_forbidden(key, reason)  PT404 raise_not_found(key)
--   PT409 raise_conflict(key) PT422 raise_validation(key, fields)
--
-- Reference implementation of the RPC pattern (domains copy this shape):
--
--   create function public.set_thing_status(p_thing uuid, p_to text, p_reason text, p_request_id uuid)
--   returns jsonb language plpgsql security definer set search_path = '' as $$
--   declare v_uid uuid := (select auth.uid()); v_row public.things%rowtype; v_replay bool;
--   begin
--     -- 0 identity and idempotency
--     if v_uid is null then perform internal.raise_unauthorized(); end if;
--     if not app.is_active() then perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive'); end if;
--     v_replay := internal.audit_replay(v_uid, p_request_id, 'thing.status_changed');
--     -- 1 validate input (PT422); reason at least app.limit('MIN_REASON_LENGTH')
--     if char_length(btrim(coalesce(p_reason, ''))) < app.limit('MIN_REASON_LENGTH') then
--       perform internal.raise_validation('validation.tooShort', jsonb_build_object('reason', jsonb_build_object('count', app.limit('MIN_REASON_LENGTH'))));
--     end if;
--     -- 2 load and lock the target; mask with PT404 when the caller cannot read it
--     select * into v_row from public.things where id = p_thing for update;
--     if not found or not app.can_obj('thing.read', v_row.chapter_id) then perform internal.raise_not_found('dbCore.errors.notFound'); end if;
--     -- 3 authorize (never role names)
--     if not app.can_obj('thing.update', v_row.chapter_id, v_row.created_by) then
--       perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
--     end if;
--     -- 4 state machine: explicit transition table, PT403 invalid_transition
--     -- 5 write   6 audit (same transaction)   7 notify   8 return the DTO with an explicit key whitelist
--     if not v_replay then
--       update public.things set status = p_to where id = p_thing;
--       perform internal.audit_append('thing.status_changed', 'thing', p_thing::text, v_row.chapter_id, null,
--                                     'thing.audit.statusChanged', '{}', '{}', null, false, p_request_id);
--     end if;
--     return jsonb_build_object('id', p_thing, 'status', p_to);
--   end $$;
--   revoke all on function public.set_thing_status(uuid, text, text, uuid) from public, anon;
--   grant execute on function public.set_thing_status(uuid, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- internal.settings: the test-environment marker lives here (inserted only by seeds/00_env.sql;
-- production never has the row). No grants to any role.
-- ---------------------------------------------------------------------------------------------
create table internal.settings (
  key   text primary key,
  value text not null
);
revoke all on internal.settings from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Clock. The test clock is honoured only when the env=test row exists AND the transaction-local
-- GUC dm.test_now is set; a session GUC alone does nothing in production.
-- ---------------------------------------------------------------------------------------------
create function internal.now() returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  v text;
begin
  if exists (select 1 from internal.settings s where s.key = 'env' and s.value = 'test') then
    v := pg_catalog.current_setting('dm.test_now', true);
    if v is not null and v <> '' then
      return v::timestamptz;
    end if;
  end if;
  return pg_catalog.transaction_timestamp();
end $$;

-- ---------------------------------------------------------------------------------------------
-- Error helpers
-- ---------------------------------------------------------------------------------------------
create function internal.raise_unauthorized() returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT401', message = 'dbCore.errors.unauthorized';
end $$;

create function internal.raise_forbidden(p_key text, p_reason text default 'permission_denied') returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT403', message = p_key, hint = p_reason;
end $$;

create function internal.raise_not_found(p_key text default 'dbCore.errors.notFound') returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT404', message = p_key;
end $$;

create function internal.raise_conflict(p_key text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT409', message = p_key;
end $$;

create function internal.raise_validation(p_key text, p_fields jsonb default null) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT422', message = p_key, detail = coalesce(p_fields::text, '');
end $$;

-- ---------------------------------------------------------------------------------------------
-- Formatting and small pure helpers
-- ---------------------------------------------------------------------------------------------
-- Matches JavaScript's toISOString: YYYY-MM-DDTHH24:MI:SS.MSZ
create function internal.iso(p_ts timestamptz) returns text
language sql stable set search_path = '' as $$
  select pg_catalog.to_char(p_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

create function internal.loc(p_en text, p_bg text) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('en', p_en, 'bg', p_bg)
$$;

-- Whole years between a date of birth and a given date (never reads the clock).
create function internal.age_on(p_dob date, p_d date) returns int
language sql immutable set search_path = '' as $$
  select case when p_dob is null then null else pg_catalog.date_part('year', pg_catalog.age(p_d, p_dob))::int end
$$;

-- Safe casts: never raise.
create function internal.try_uuid(p_text text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return p_text::uuid;
exception when others then
  return null;
end $$;

create function internal.try_date(p_text text) returns date
language plpgsql immutable set search_path = '' as $$
begin
  return p_text::date;
exception when others then
  return null;
end $$;

create function internal.try_timestamptz(p_text text) returns timestamptz
language plpgsql stable set search_path = '' as $$
begin
  return p_text::timestamptz;
exception when others then
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Trigger helpers
-- ---------------------------------------------------------------------------------------------
create function internal.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := internal.now();
  return new;
end $$;

create function internal.deny_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
end $$;

-- ---------------------------------------------------------------------------------------------
-- app.limit(key): shared constants (app.limits is filled by the generated migration).
-- Fails closed on a missing key. Definer because authenticated has no table privileges on app.limits.
-- ---------------------------------------------------------------------------------------------
create function app.limit(p_key text) returns int
language plpgsql stable security definer set search_path = '' as $$
declare
  v int;
begin
  select l.value into v from app.limits l where l.key = p_key;
  if not found then
    raise exception using errcode = 'PT422', message = 'dbCore.errors.unknownLimit', detail = p_key;
  end if;
  return v;
end $$;

revoke all on function internal.now(), internal.raise_unauthorized(), internal.raise_forbidden(text, text),
  internal.raise_not_found(text), internal.raise_conflict(text), internal.raise_validation(text, jsonb),
  internal.iso(timestamptz), internal.loc(text, text), internal.age_on(date, date), internal.try_uuid(text),
  internal.try_date(text), internal.try_timestamptz(text), internal.touch_updated_at(), internal.deny_mutation()
  from public, anon, authenticated;
revoke all on function app.limit(text) from public, anon;
grant execute on function app.limit(text) to authenticated;
