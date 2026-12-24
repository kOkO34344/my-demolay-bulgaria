-- M2g.1: the daily roll-up and the 12-month purge, both run by pg_cron (supabase/ops/usage-schedules.sql).

-- The cells of one Sofia day, computed from the raw rows: sign-ins (kind 'login', feature 'login') and events.
-- Shared by the roll-up and by the reads (for today, which the roll-up may not have reached yet).
create function internal.usage_cells_for_day(p_day date)
returns table (day date, kind text, feature_key text, chapter_id uuid, country_code text, city text,
               device_class text, is_minor boolean, events bigint, users bigint, sessions bigint)
language sql stable security definer set search_path = '' as $$
  with bounds as (
    select (p_day::timestamp at time zone 'Europe/Sofia') as lo,
           ((p_day + 1)::timestamp at time zone 'Europe/Sofia') as hi)
  select p_day, 'login'::text, 'login'::text, s.chapter_id, s.country_code, s.city, s.device_class, s.is_minor,
         count(*)::bigint, count(distinct s.user_id)::bigint, count(*)::bigint
    from public.usage_sessions s, bounds b
   where s.started_at >= b.lo and s.started_at < b.hi
   group by s.chapter_id, s.country_code, s.city, s.device_class, s.is_minor
  union all
  select p_day, e.kind, e.feature_key, e.chapter_id, s.country_code, s.city, s.device_class, e.is_minor,
         count(*)::bigint, count(distinct e.user_id)::bigint, count(distinct e.session_id)::bigint
    from public.usage_events e join public.usage_sessions s on s.id = e.session_id, bounds b
   where e.occurred_at >= b.lo and e.occurred_at < b.hi
   group by e.kind, e.feature_key, e.chapter_id, s.country_code, s.city, s.device_class, e.is_minor
$$;

-- Recomputes the last p_days Sofia days (today included) from the raw rows: delete and insert per day in one
-- transaction, so a second run gives the same rows. Returns the number of cells written.
create function internal.usage_rollup(p_days int default 2) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (internal.now() at time zone 'Europe/Sofia')::date;
  v_day date;
  v_n int;
  v_total int := 0;
begin
  if p_days is null or p_days < 1 or p_days > 400 then
    perform internal.raise_validation('usageDb.errors.invalidRange', pg_catalog.jsonb_build_object('days', 'usageDb.errors.invalidRange'));
  end if;
  for v_day in select g::date from pg_catalog.generate_series(v_today - (p_days - 1), v_today, interval '1 day') g loop
    delete from public.usage_daily d where d.day = v_day;
    insert into public.usage_daily (day, kind, feature_key, chapter_id, country_code, city, device_class, is_minor, events, users, sessions)
    select c.day, c.kind, c.feature_key, c.chapter_id, c.country_code, c.city, c.device_class, c.is_minor, c.events, c.users, c.sessions
      from internal.usage_cells_for_day(v_day) c;
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
  end loop;
  return v_total;
end $$;

-- Deletes raw sessions (their events cascade) that started before the cutoff, in batches of p_limit, but only
-- for Sofia days already present in usage_daily. Never touches usage_daily. Returns the sessions deleted.
create function internal.usage_purge(
  p_before timestamptz default internal.now() - interval '12 months', p_limit int default 5000) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
  v_total int := 0;
  v_batch int := least(greatest(coalesce(p_limit, 5000), 1), 50000);
begin
  loop
    delete from public.usage_sessions s
     where s.id in (
       select x.id from public.usage_sessions x
        where x.started_at < p_before
          and exists (select 1 from public.usage_daily d
                       where d.day = (x.started_at at time zone 'Europe/Sofia')::date and d.kind = 'login')
        limit v_batch);
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
    exit when v_n < v_batch;
  end loop;
  return v_total;
end $$;

revoke all on function internal.usage_cells_for_day(date), internal.usage_rollup(int),
  internal.usage_purge(timestamptz, int) from public, anon, authenticated;
