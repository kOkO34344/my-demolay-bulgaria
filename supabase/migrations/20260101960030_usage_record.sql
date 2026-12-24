-- M2g.1: writing usage. A sign-in session is stored by the `usage-session` edge function (service role, the
-- verified user id from the JWT, the client address from the platform header); events are posted by the app.
-- Neither writes an audit row (operational records, like the accounts purge, M3 decision 17).

-- Stores one sign-in. The member must be active. A member under 18, or with no known date of birth, is a minor
-- (a roll-up dimension only: the full IP is stored for everyone). At most 10 sessions per user per hour.
-- members.last_login_at is left alone: the foundation exposes no write path for it (M2g.0).
create function internal.usage_record_session(
  p_user uuid, p_ip inet, p_country text, p_region text, p_city text, p_lat numeric, p_lon numeric,
  p_ua_family text, p_device text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.members;
  v_birth date;
  v_at timestamptz := internal.now();
  v_minor boolean;
  v_id uuid;
begin
  select * into v_member from public.members m where m.user_id = p_user;
  if not found or v_member.status <> 'active' then
    perform internal.raise_forbidden('usageDb.errors.forbidden', 'account_inactive');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('usage_session:' || p_user::text, 0));
  if (select count(*) from public.usage_sessions s
       where s.user_id = p_user and s.started_at > v_at - interval '1 hour') >= 10 then
    perform internal.raise_conflict('usageDb.errors.rateLimited');
  end if;
  select p.birth_date into v_birth from public.member_private p where p.user_id = p_user;
  v_minor := v_birth is null
          or pg_catalog.date_part('year', pg_catalog.age((v_at at time zone 'Europe/Sofia')::date, v_birth)) < app.limit('ADULT_AGE');
  insert into public.usage_sessions (user_id, chapter_id, member_type, is_minor, started_at, last_seen_at, ip, ip_truncated,
                                     country_code, region, city, lat, lon, ua_family, device_class)
  values (p_user, v_member.chapter_id, v_member.member_type, v_minor, v_at, v_at, p_ip, false,
          case when p_country ~ '^[A-Za-z]{2}$' then pg_catalog.upper(p_country) end,
          nullif(pg_catalog.left(btrim(coalesce(p_region, '')), 80), ''),
          nullif(pg_catalog.left(btrim(coalesce(p_city, '')), 80), ''),
          case when p_lat between -90 and 90 then pg_catalog.round(p_lat, 2) end,
          case when p_lon between -180 and 180 then pg_catalog.round(p_lon, 2) end,
          nullif(pg_catalog.left(btrim(coalesce(p_ua_family, '')), 40), ''),
          case when p_device in ('phone', 'tablet', 'desktop', 'other') then p_device else 'other' end)
  returning id into v_id;
  return v_id;
end $$;

-- The door the edge function calls (PostgREST exposes public only). Service role only.
create function public.service_usage_record_session(
  p_user uuid, p_ip inet, p_country text default null, p_region text default null, p_city text default null,
  p_lat numeric default null, p_lon numeric default null, p_ua_family text default null, p_device text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return pg_catalog.jsonb_build_object('sessionId',
    internal.usage_record_session(p_user, p_ip, p_country, p_region, p_city, p_lat, p_lon, p_ua_family, p_device));
end $$;

-- Records which geo database is loaded (scripts/build-geo-db.mjs). Service role only.
create function public.service_usage_geo_attribution_set(p_source text, p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_source is null or char_length(btrim(p_source)) not between 1 and 200
     or p_version is null or char_length(btrim(p_version)) not between 1 and 40 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('source', 'invalid'));
  end if;
  insert into public.usage_geo_attribution (id, source, version, loaded_at)
  values (1, btrim(p_source), btrim(p_version), internal.now())
  on conflict (id) do update set source = excluded.source, version = excluded.version, loaded_at = excluded.loaded_at;
  return pg_catalog.jsonb_build_object('source', btrim(p_source), 'version', btrim(p_version));
end $$;

-- Feature events from the app: [{kind: 'page'|'feature', key: <code>}], at most 20 per call and 600 per session
-- per Sofia day. The session must be the caller's and younger than 24 hours. Unknown keys are dropped. Returns
-- the number stored and moves last_seen_at.
create function public.record_usage_events(p_session_id uuid, p_events jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz;
  v_session public.usage_sessions;
  v_today int;
  v_n int;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_at := internal.now();
  select * into v_session from public.usage_sessions s where s.id = p_session_id for update;
  if not found or v_session.user_id <> v_uid or v_session.started_at <= v_at - interval '24 hours' then
    perform internal.raise_forbidden('usageDb.errors.forbidden', 'permission_denied');
  end if;
  if p_events is null or pg_catalog.jsonb_typeof(p_events) <> 'array' then
    perform internal.raise_validation('usageDb.errors.invalidEvents', pg_catalog.jsonb_build_object('events', 'usageDb.errors.invalidEvents'));
  end if;
  if pg_catalog.jsonb_array_length(p_events) > 20 then
    perform internal.raise_conflict('usageDb.errors.rateLimited');
  end if;
  select count(*) into v_today from public.usage_events e
   where e.session_id = p_session_id
     and (e.occurred_at at time zone 'Europe/Sofia')::date = (v_at at time zone 'Europe/Sofia')::date;
  if v_today + pg_catalog.jsonb_array_length(p_events) > 600 then
    perform internal.raise_conflict('usageDb.errors.rateLimited');
  end if;
  insert into public.usage_events (session_id, user_id, chapter_id, is_minor, occurred_at, kind, feature_key)
  select v_session.id, v_uid, v_session.chapter_id, v_session.is_minor, v_at, e ->> 'kind', e ->> 'key'
    from pg_catalog.jsonb_array_elements(p_events) e
   where pg_catalog.jsonb_typeof(e) = 'object'
     and (e ->> 'kind') in ('page', 'feature')
     and exists (select 1 from app.usage_features f where f.key = (e ->> 'key'));
  get diagnostics v_n = row_count;
  update public.usage_sessions set last_seen_at = v_at where id = v_session.id;
  return v_n;
end $$;

revoke all on function internal.usage_record_session(uuid, inet, text, text, text, numeric, numeric, text, text)
  from public, anon, authenticated;
revoke all on function public.service_usage_record_session(uuid, inet, text, text, text, numeric, numeric, text, text),
  public.service_usage_geo_attribution_set(text, text) from public, anon, authenticated;
grant execute on function public.service_usage_record_session(uuid, inet, text, text, text, numeric, numeric, text, text),
  public.service_usage_geo_attribution_set(text, text) to service_role;
revoke all on function public.record_usage_events(uuid, jsonb) from public, anon;
grant execute on function public.record_usage_events(uuid, jsonb) to authenticated;
