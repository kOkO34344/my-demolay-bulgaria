-- Comms: own-notification reads, mark-read and preference RPCs. None of them is audited (personal
-- state); none takes a request id because they are naturally idempotent.
-- Notification JSON: {id, userId, category, title, body, link, actorId, createdAt, readAt}.

create function public.notification_list(
  p_filter text default 'all', p_category text default 'all', p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if coalesce(p_filter, '') not in ('all', 'unread') then
    perform internal.raise_validation('comms.errors.invalidQuery', pg_catalog.jsonb_build_object('filter', 'invalid'));
  end if;
  if coalesce(p_category, '') <> 'all'
     and coalesce(p_category, '') not in ('announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system') then
    perform internal.raise_validation('comms.errors.invalidQuery', pg_catalog.jsonb_build_object('category', 'invalid'));
  end if;
  if not app.is_active() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'id', x.id, 'userId', x.user_id, 'category', x.category, 'title', x.title, 'body', x.body,
             'link', x.link, 'actorId', x.actor_id, 'createdAt', internal.iso(x.created_at),
             'readAt', case when x.read_at is null then null else internal.iso(x.read_at) end)
           order by x.created_at desc, x.id desc)
      from (select n.* from public.notifications n
             where n.user_id = v_uid
               and (p_filter = 'all' or n.read_at is null)
               and (p_category = 'all' or n.category = p_category)
             order by n.created_at desc, n.id desc
             limit v_limit) x), '[]'::jsonb);
end $$;

-- Invoker: RLS on notifications gives the own-row and active-account gate.
create function public.notification_unread_count() returns int
language sql stable security invoker set search_path = '' as $$
  select count(*)::int from public.notifications n where n.read_at is null
$$;

create function public.notification_mark_read(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not exists (select 1 from public.notifications n where n.id = p_id and n.user_id = v_uid) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  update public.notifications n set read_at = internal.now()
   where n.id = p_id and n.user_id = v_uid and n.read_at is null;
end $$;

create function public.notification_mark_all_read() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_count int;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  update public.notifications n set read_at = internal.now() where n.user_id = v_uid and n.read_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create function public.notification_preferences_get() returns jsonb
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
  return internal.prefs_json(v_uid);
end $$;

-- Validates all seven categories ({inApp, email} booleans) and the digest; stores only those keys.
create function public.notification_preferences_update(p_prefs jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_cat text;
  v_cats jsonb := '{}'::jsonb;
  v_digest text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if pg_catalog.jsonb_typeof(p_prefs) is distinct from 'object' then
    perform internal.raise_validation('comms.errors.invalidPreferences', pg_catalog.jsonb_build_object('field', 'prefs'));
  end if;
  if pg_catalog.jsonb_typeof(p_prefs -> 'categories') is distinct from 'object' then
    perform internal.raise_validation('comms.errors.invalidPreferences', pg_catalog.jsonb_build_object('field', 'categories'));
  end if;
  foreach v_cat in array array['announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system'] loop
    if pg_catalog.jsonb_typeof(p_prefs -> 'categories' -> v_cat) is distinct from 'object'
       or pg_catalog.jsonb_typeof(p_prefs -> 'categories' -> v_cat -> 'inApp') is distinct from 'boolean'
       or pg_catalog.jsonb_typeof(p_prefs -> 'categories' -> v_cat -> 'email') is distinct from 'boolean' then
      perform internal.raise_validation('comms.errors.invalidPreferences', pg_catalog.jsonb_build_object('field', 'categories.' || v_cat));
    end if;
    v_cats := v_cats || pg_catalog.jsonb_build_object(v_cat, pg_catalog.jsonb_build_object(
      'inApp', (p_prefs -> 'categories' -> v_cat -> 'inApp'), 'email', (p_prefs -> 'categories' -> v_cat -> 'email')));
  end loop;
  if pg_catalog.jsonb_typeof(p_prefs -> 'digest') is distinct from 'string'
     or (p_prefs ->> 'digest') not in ('off', 'daily', 'weekly') then
    perform internal.raise_validation('comms.errors.invalidDigest', pg_catalog.jsonb_build_object('field', 'digest'));
  end if;
  v_digest := p_prefs ->> 'digest';
  insert into public.notification_prefs (user_id, categories, digest) values (v_uid, v_cats, v_digest)
  on conflict (user_id) do update set categories = excluded.categories, digest = excluded.digest;
  return internal.prefs_json(v_uid);
end $$;

revoke all on function public.notification_list(text, text, int), public.notification_unread_count(),
  public.notification_mark_read(uuid), public.notification_mark_all_read(),
  public.notification_preferences_get(), public.notification_preferences_update(jsonb) from public, anon;
grant execute on function public.notification_list(text, text, int), public.notification_unread_count(),
  public.notification_mark_read(uuid), public.notification_mark_all_read(),
  public.notification_preferences_get(), public.notification_preferences_update(jsonb) to authenticated;
