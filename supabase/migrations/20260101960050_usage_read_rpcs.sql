-- M2g.1: the aggregate reads behind /admin/usage. analytics.read anywhere (the EO, the National Representative,
-- the National Secretary and the system administrator). No suppression: every cell is returned with its real
-- count, even a group of one (owner, 2026-12-22). No result holds an IP, a user id or a session id.

-- Validates the range (both days, from <= to, at most 400 days); PT422 otherwise.
create function internal.usage_check_range(p_from date, p_to date) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 400 then
    perform internal.raise_validation('usageDb.errors.invalidRange', pg_catalog.jsonb_build_object('range', 'usageDb.errors.invalidRange'));
  end if;
end $$;

-- The caller must hold `p_perm` anywhere; PT403 otherwise.
create function internal.usage_gate(p_perm text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere(p_perm) then
    perform internal.raise_forbidden('usageDb.errors.forbidden', 'permission_denied');
  end if;
  return v_uid;
end $$;

-- Every cell of the range: the roll-up for the days before today, the raw rows for today.
create function internal.usage_cells(p_from date, p_to date, p_include_minors boolean)
returns table (day date, kind text, feature_key text, chapter_id uuid, country_code text, city text,
               device_class text, is_minor boolean, events bigint, users bigint, sessions bigint)
language sql stable security definer set search_path = '' as $$
  with t as (select (internal.now() at time zone 'Europe/Sofia')::date as today)
  select d.day, d.kind, d.feature_key, d.chapter_id, d.country_code, d.city, d.device_class, d.is_minor, d.events, d.users, d.sessions
    from public.usage_daily d, t
   where d.day between p_from and least(p_to, t.today - 1)
     and (coalesce(p_include_minors, true) or not d.is_minor)
  union all
  select c.day, c.kind, c.feature_key, c.chapter_id, c.country_code, c.city, c.device_class, c.is_minor, c.events, c.users, c.sessions
    from t, lateral internal.usage_cells_for_day(t.today) c
   where t.today between p_from and p_to
     and (coalesce(p_include_minors, true) or not c.is_minor)
$$;

create function internal.usage_geo_json() returns jsonb
language sql stable security definer set search_path = '' as $$
  select (select pg_catalog.jsonb_build_object('source', g.source, 'version', g.version, 'loadedAt', internal.iso(g.loaded_at))
            from public.usage_geo_attribution g where g.id = 1)
$$;

create function public.usage_overview(p_from date, p_to date, p_include_minors boolean default true) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform internal.usage_gate('analytics.read');
  perform internal.usage_check_range(p_from, p_to);
  with c as (select * from internal.usage_cells(p_from, p_to, p_include_minors)),
  lo as (select (p_from::timestamp at time zone 'Europe/Sofia') as lo, ((p_to + 1)::timestamp at time zone 'Europe/Sofia') as hi)
  select pg_catalog.jsonb_build_object(
    'from', p_from, 'to', p_to, 'includeMinors', coalesce(p_include_minors, true),
    'totals', pg_catalog.jsonb_build_object(
      'logins', coalesce((select sum(c.events) from c where c.kind = 'login'), 0)::bigint,
      'events', coalesce((select sum(c.events) from c where c.kind <> 'login'), 0)::bigint,
      -- distinct people over the period, from the raw rows (kept 12 months)
      'users', (select count(distinct s.user_id) from public.usage_sessions s, lo
                 where s.started_at >= lo.lo and s.started_at < lo.hi
                   and (coalesce(p_include_minors, true) or not s.is_minor))::bigint),
    'series', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('day', x.day, 'users', x.users, 'logins', x.logins) order by x.day)
        from (select g::date as day,
                     coalesce((select sum(c.users) from c where c.kind = 'login' and c.day = g::date), 0)::bigint as users,
                     coalesce((select sum(c.events) from c where c.kind = 'login' and c.day = g::date), 0)::bigint as logins
                from pg_catalog.generate_series(p_from, p_to, interval '1 day') g) x), '[]'::jsonb),
    'topFeatures', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', x.feature_key, 'events', x.events, 'users', x.users) order by x.events desc, x.feature_key)
        from (select c.feature_key, sum(c.events)::bigint as events, sum(c.users)::bigint as users
                from c where c.kind <> 'login' group by c.feature_key order by sum(c.events) desc, c.feature_key limit 10) x), '[]'::jsonb),
    'topChapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'chapterId', x.chapter_id,
               'chapterName', (select internal.loc(ch.name_en, ch.name_bg) from public.chapters ch where ch.id = x.chapter_id),
               'logins', x.logins, 'users', x.users) order by x.logins desc, x.chapter_id)
        from (select c.chapter_id, sum(c.events)::bigint as logins, sum(c.users)::bigint as users
                from c where c.kind = 'login' group by c.chapter_id order by sum(c.events) desc, c.chapter_id limit 10) x), '[]'::jsonb),
    'topCities', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('countryCode', x.country_code, 'city', x.city, 'logins', x.logins, 'users', x.users)
                                  order by x.logins desc, x.country_code, x.city)
        from (select c.country_code, c.city, sum(c.events)::bigint as logins, sum(c.users)::bigint as users
                from c where c.kind = 'login' group by c.country_code, c.city
               order by sum(c.events) desc, c.country_code, c.city limit 10) x), '[]'::jsonb),
    'geo', internal.usage_geo_json())
  into v_result;
  return v_result;
end $$;

-- One dimension over the range: feature, chapter, city, country or device. For the place dimensions the cells
-- are the sign-ins, or the events of p_feature when it is given.
create function public.usage_breakdown(
  p_dimension text, p_from date, p_to date, p_feature text default null, p_include_minors boolean default true) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rows jsonb;
begin
  perform internal.usage_gate('analytics.read');
  if p_dimension is null or not (p_dimension = any (array['feature', 'chapter', 'city', 'country', 'device'])) then
    perform internal.raise_validation('usageDb.errors.invalidDimension', pg_catalog.jsonb_build_object('dimension', 'usageDb.errors.invalidDimension'));
  end if;
  perform internal.usage_check_range(p_from, p_to);
  with c as (
    select * from internal.usage_cells(p_from, p_to, p_include_minors) x
     where case when p_dimension = 'feature' then x.kind <> 'login' and (p_feature is null or x.feature_key = p_feature)
                when p_feature is null then x.kind = 'login'
                else x.kind <> 'login' and x.feature_key = p_feature end),
  g as (
    select case p_dimension when 'feature' then c.feature_key when 'chapter' then c.chapter_id::text
                            when 'country' then c.country_code when 'device' then c.device_class
                            else coalesce(c.country_code, '') || '|' || coalesce(c.city, '') end as k,
           max(c.feature_key) filter (where p_dimension = 'feature') as feature_key,
           max(c.chapter_id::text) filter (where p_dimension = 'chapter') as chapter_id,
           max(c.country_code) filter (where p_dimension in ('city', 'country')) as country_code,
           max(c.city) filter (where p_dimension = 'city') as city,
           max(c.device_class) filter (where p_dimension = 'device') as device_class,
           sum(c.events)::bigint as events, sum(c.users)::bigint as users, sum(c.sessions)::bigint as sessions
      from c group by 1)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'key', g.k, 'featureKey', g.feature_key, 'chapterId', g.chapter_id::uuid,
           'chapterName', (select internal.loc(ch.name_en, ch.name_bg) from public.chapters ch where ch.id = g.chapter_id::uuid),
           'countryCode', g.country_code, 'city', g.city, 'deviceClass', g.device_class,
           'events', g.events, 'users', g.users, 'sessions', g.sessions) order by g.events desc, g.k), '[]'::jsonb)
    into v_rows from g;
  return pg_catalog.jsonb_build_object('dimension', p_dimension, 'from', p_from, 'to', p_to, 'feature', p_feature, 'rows', v_rows);
end $$;

revoke all on function internal.usage_check_range(date, date), internal.usage_gate(text),
  internal.usage_cells(date, date, boolean), internal.usage_geo_json() from public, anon, authenticated;
revoke all on function public.usage_overview(date, date, boolean), public.usage_breakdown(text, date, date, text, boolean)
  from public, anon;
grant execute on function public.usage_overview(date, date, boolean), public.usage_breakdown(text, date, date, text, boolean)
  to authenticated;
