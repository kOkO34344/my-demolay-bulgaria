-- M2h.1: the eighth notification category, 'chat' (messages and comments; M2h Decision 5): in-app on, e-mail off by default.
-- Every place in the database that lists the categories learns it: the two check constraints, the defaults, the preferences
-- check, notify_users, the list filter and the preferences update. The bodies are those of 20260101000090_notify.sql and
-- 20260101400020_comms_notification_rpcs.sql with 'chat' added and nothing else changed; grants stay (create or replace).
-- notify_users, notification_list and notification_preferences_update are not in the spec's list: without them no 'chat'
-- notification could be sent or filtered, and saving preferences would fail the new eight-key check.

alter table public.notifications drop constraint notifications_category_check;
alter table public.notifications add constraint notifications_category_check
  check (category in ('announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system', 'chat'));

alter table public.email_outbox drop constraint email_outbox_category_check;
alter table public.email_outbox add constraint email_outbox_category_check
  check (category in ('announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system', 'chat'));

create or replace function internal.default_notification_prefs() returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'categories', pg_catalog.jsonb_build_object(
      'announcements', '{"inApp":true,"email":true}'::jsonb,
      'events',        '{"inApp":true,"email":true}'::jsonb,
      'resources',     '{"inApp":true,"email":false}'::jsonb,
      'chapter',       '{"inApp":true,"email":false}'::jsonb,
      'approvals',     '{"inApp":true,"email":true}'::jsonb,
      'account',       '{"inApp":true,"email":true}'::jsonb,
      'system',        '{"inApp":true,"email":false}'::jsonb,
      'chat',          '{"inApp":true,"email":false}'::jsonb),
    'digest', 'off')
$$;

-- The eight categories, each {inApp, email} booleans.
create or replace function internal.valid_notification_categories(p_categories jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_typeof(p_categories) = 'object'
     and (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(p_categories) k)
         = array['account', 'announcements', 'approvals', 'chapter', 'chat', 'events', 'resources', 'system']
     and not exists (
       select 1 from pg_catalog.jsonb_each(p_categories) e
        where pg_catalog.jsonb_typeof(e.value) <> 'object'
           or pg_catalog.jsonb_typeof(e.value -> 'inApp') <> 'boolean'
           or pg_catalog.jsonb_typeof(e.value -> 'email') <> 'boolean')
$$;

-- Stored rows get the new key with its default; what people chose for the other seven stays.
update public.notification_prefs
   set categories = categories
       || pg_catalog.jsonb_build_object('chat', (internal.default_notification_prefs()) -> 'categories' -> 'chat')
 where not pg_catalog.jsonb_exists(categories, 'chat');

create or replace function internal.notify_users(
  p_users uuid[], p_category text, p_key text, p_params jsonb default '{}', p_link jsonb default null,
  p_actor uuid default null, p_dedupe_key text default null, p_broadcast_id uuid default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_prefs jsonb;
  v_digest text;
  v_in_app boolean;
  v_email boolean;
  v_count int := 0;
  v_inserted int;
  v_title jsonb := pg_catalog.jsonb_build_object('kind', 'key', 'key', p_key || '.title', 'params', coalesce(p_params, '{}'::jsonb));
  v_body jsonb := pg_catalog.jsonb_build_object('kind', 'key', 'key', p_key || '.body', 'params', coalesce(p_params, '{}'::jsonb));
begin
  if p_category not in ('announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system', 'chat') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('category', p_category));
  end if;
  for r in
    select distinct m.user_id
      from unnest(coalesce(p_users, '{}'::uuid[])) u
      join public.members m on m.user_id = u
     where m.status = 'active' and m.user_id is distinct from p_actor
  loop
    select p.categories, p.digest into v_prefs, v_digest from public.notification_prefs p where p.user_id = r.user_id;
    if v_prefs is null then
      v_prefs := (internal.default_notification_prefs()) -> 'categories';
      v_digest := 'off';
    end if;
    v_in_app := coalesce((v_prefs -> p_category ->> 'inApp')::boolean, true);
    v_email := coalesce((v_prefs -> p_category ->> 'email')::boolean, false);
    v_inserted := 1;
    if v_in_app then
      insert into public.notifications (user_id, category, title, body, link, actor_id, dedupe_key, broadcast_id)
      values (r.user_id, p_category, v_title, v_body, p_link, p_actor, p_dedupe_key, p_broadcast_id)
      on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
      get diagnostics v_inserted = row_count;
      v_count := v_count + v_inserted;
    end if;
    if v_email and v_inserted > 0 then
      insert into public.email_outbox (user_id, category, key, params, mode)
      values (r.user_id, p_category, p_key, coalesce(p_params, '{}'::jsonb),
              case when v_digest <> 'off' then 'digest' else 'immediate' end);
    end if;
  end loop;
  return v_count;
end $$;

create or replace function public.notification_list(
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
     and coalesce(p_category, '') not in ('announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system', 'chat') then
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

-- Validates all eight categories ({inApp, email} booleans) and the digest; stores only those keys.
create or replace function public.notification_preferences_update(p_prefs jsonb) returns jsonb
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
  foreach v_cat in array array['announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system', 'chat'] loop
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
