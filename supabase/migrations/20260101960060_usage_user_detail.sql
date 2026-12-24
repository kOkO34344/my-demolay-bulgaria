-- M2g.1: the per-person reads, behind analytics.user.read (the same admins). They return the full IP address
-- (for every member, minors included: owner, 2026-12-22, flagged for counsel) and each call writes exactly one
-- usage.user_viewed audit row. No IP, city or user agent is ever put in the audit metadata.

create function internal.usage_session_json(s public.usage_sessions) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'startedAt', internal.iso(s.started_at), 'lastSeenAt', internal.iso(s.last_seen_at),
    'ip', case when s.ip is null then null else pg_catalog.host(s.ip) end,
    'countryCode', s.country_code, 'region', s.region, 'city', s.city, 'lat', s.lat, 'lon', s.lon,
    'uaFamily', s.ua_family, 'deviceClass', s.device_class, 'isMinor', s.is_minor,
    'chapterId', s.chapter_id)
$$;

create function public.usage_user_detail(p_user uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.members;
  v_lo timestamptz;
  v_hi timestamptz;
  v_result jsonb;
begin
  perform internal.usage_gate('analytics.user.read');
  perform internal.usage_check_range(p_from, p_to);
  select * into v_member from public.members m where m.user_id = p_user;
  if not found then
    perform internal.raise_not_found('usageDb.errors.notFound');
  end if;
  v_lo := p_from::timestamp at time zone 'Europe/Sofia';
  v_hi := (p_to + 1)::timestamp at time zone 'Europe/Sofia';
  select pg_catalog.jsonb_build_object(
    'member', internal.person_ref(p_user),
    'chapterId', v_member.chapter_id,
    'from', p_from, 'to', p_to,
    'sessions', coalesce((
      select pg_catalog.jsonb_agg(internal.usage_session_json(s) order by s.started_at desc)
        from (select * from public.usage_sessions x
               where x.user_id = p_user and x.started_at >= v_lo and x.started_at < v_hi
               order by x.started_at desc limit 200) s), '[]'::jsonb),
    'features', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', f.feature_key, 'events', f.n) order by f.n desc, f.feature_key)
        from (select e.feature_key, count(*)::bigint as n from public.usage_events e
               where e.user_id = p_user and e.occurred_at >= v_lo and e.occurred_at < v_hi
               group by e.feature_key) f), '[]'::jsonb),
    'lastSeenAt', (select internal.iso(max(s.last_seen_at)) from public.usage_sessions s where s.user_id = p_user))
  into v_result;
  perform internal.audit_append('usage.user_viewed', 'member', p_user::text, v_member.chapter_id, p_user,
    'messages.audit.usageUserViewed', '{}'::jsonb,
    pg_catalog.jsonb_build_object('scope', 'user', 'from', p_from, 'to', p_to));
  return v_result;
end $$;

-- The newest sign-ins across people ("where from"), with the address and city; at most 100 per call.
create function public.usage_recent_sessions(p_limit int default 50, p_before timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_items jsonb;
  v_count int;
begin
  perform internal.usage_gate('analytics.user.read');
  select coalesce(pg_catalog.jsonb_agg(internal.usage_session_json(s) || pg_catalog.jsonb_build_object('member', internal.person_ref(s.user_id))
                                       order by s.started_at desc, s.id), '[]'::jsonb),
         count(*)::int
    into v_items, v_count
    from (select * from public.usage_sessions x
           where p_before is null or x.started_at < p_before
           order by x.started_at desc, x.id limit v_limit) s;
  perform internal.audit_append('usage.user_viewed', 'member', null, null, null,
    'messages.audit.usageRecentViewed', '{}'::jsonb,
    pg_catalog.jsonb_build_object('scope', 'recent', 'count', v_count));
  return pg_catalog.jsonb_build_object('items', v_items,
    'nextBefore', case when v_count = v_limit then (select internal.iso(min((x ->> 'startedAt')::timestamptz)) from pg_catalog.jsonb_array_elements(v_items) x) end);
end $$;

revoke all on function internal.usage_session_json(public.usage_sessions) from public, anon, authenticated;
revoke all on function public.usage_user_detail(uuid, date, date), public.usage_recent_sessions(int, timestamptz) from public, anon;
grant execute on function public.usage_user_detail(uuid, date, date), public.usage_recent_sessions(int, timestamptz) to authenticated;
