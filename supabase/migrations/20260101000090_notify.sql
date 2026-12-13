-- Notifications, preferences and the e-mail outbox, with the ONE final internal.notify_users.
-- The foundation owns them from the start; nobody replaces them later (comms-audit owns only the
-- read and preference RPCs and the broadcast). person_ref and the member-lock hook registry live here too.

create function internal.default_notification_prefs() returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'categories', pg_catalog.jsonb_build_object(
      'announcements', '{"inApp":true,"email":true}'::jsonb,
      'events',        '{"inApp":true,"email":true}'::jsonb,
      'resources',     '{"inApp":true,"email":false}'::jsonb,
      'chapter',       '{"inApp":true,"email":false}'::jsonb,
      'approvals',     '{"inApp":true,"email":true}'::jsonb,
      'account',       '{"inApp":true,"email":true}'::jsonb,
      'system',        '{"inApp":true,"email":false}'::jsonb),
    'digest', 'off')
$$;

-- The seven categories, each {inApp, email} booleans.
create function internal.valid_notification_categories(p_categories jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_typeof(p_categories) = 'object'
     and (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(p_categories) k)
         = array['account', 'announcements', 'approvals', 'chapter', 'events', 'resources', 'system']
     and not exists (
       select 1 from pg_catalog.jsonb_each(p_categories) e
        where pg_catalog.jsonb_typeof(e.value) <> 'object'
           or pg_catalog.jsonb_typeof(e.value -> 'inApp') <> 'boolean'
           or pg_catalog.jsonb_typeof(e.value -> 'email') <> 'boolean')
$$;

create table public.notification_prefs (
  user_id    uuid primary key references public.members (user_id) on delete cascade,
  categories jsonb not null default ((internal.default_notification_prefs()) -> 'categories')
             check (internal.valid_notification_categories(categories)),
  digest     text not null default 'off' check (digest in ('off', 'daily', 'weekly')),
  updated_at timestamptz not null default internal.now()
);
comment on table public.notification_prefs is 'PII: per-member notification preferences. Absent row = defaults.';

create table public.notifications (
  id           uuid primary key default extensions.gen_random_uuid(),
  user_id      uuid not null references public.members (user_id) on delete cascade,
  category     text not null check (category in ('announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system')),
  title        jsonb not null,
  body         jsonb not null,
  link         jsonb,
  actor_id     uuid,
  dedupe_key   text,
  broadcast_id uuid,
  created_at   timestamptz not null default internal.now(),
  read_at      timestamptz
);
create unique index notifications_dedupe_key on public.notifications (user_id, dedupe_key) where dedupe_key is not null;
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_broadcast_idx on public.notifications (broadcast_id) where broadcast_id is not null;
comment on table public.notifications is 'PII: in-app notifications. broadcast_id carries no FK (comms-audit owns notification_broadcasts).';

create table public.email_outbox (
  id         uuid primary key default extensions.gen_random_uuid(),
  user_id    uuid not null references public.members (user_id) on delete cascade,
  category   text not null check (category in ('announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system')),
  key        text not null,
  params     jsonb not null default '{}',
  mode       text not null check (mode in ('immediate', 'digest')),
  state      text not null default 'pending' check (state in ('pending', 'sent', 'failed', 'skipped')),
  attempts   int not null default 0,
  last_error text,
  created_at timestamptz not null default internal.now(),
  sent_at    timestamptz
);
create index email_outbox_user_idx on public.email_outbox (user_id);
create index email_outbox_pending_idx on public.email_outbox (state, created_at) where state = 'pending';
comment on table public.email_outbox is 'PII: e-mail queue for the M4 sender. service_role only.';

do $$
declare
  t text;
begin
  foreach t in array array['notification_prefs', 'notifications', 'email_outbox'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;
grant select, update, delete on public.email_outbox to service_role;

create trigger notification_prefs_touch before update on public.notification_prefs
  for each row execute function internal.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- notify_users: dedupes recipients and by dedupe_key, skips null ids, the actor and non-active
-- recipients, honours notification_prefs inApp (default true), queues e-mail rows (mode digest when
-- digest <> 'off', else immediate), never fails the caller on a missing recipient. Returns the
-- number of in-app rows inserted. The title is p_key || '.title', the body p_key || '.body'.
-- ---------------------------------------------------------------------------------------------
create function internal.notify_users(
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
  if p_category not in ('announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system') then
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

-- Active members holding `perm` covering the chapter (null chapter = national objects). Server-side
-- recipient resolution: domains never take recipient lists from the client.
create function internal.audience_with_permission(p_perm text, p_chapter uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_target jsonb := case when p_chapter is null then '{"chapterId":null,"level":"national"}'::jsonb
                         else pg_catalog.jsonb_build_object('chapterId', p_chapter) end;
  v_at timestamptz := internal.now();
begin
  perform internal.assert_permission(p_perm);
  return (select coalesce(array_agg(m.user_id order by m.user_id), '{}'::uuid[])
            from public.members m
           where m.status = 'active' and internal.can_for(m.user_id, p_perm, v_target, v_at));
end $$;

-- Exactly {id, displayName{en,bg}, avatarUrl}; never contact data. avatarUrl carries the storage path
-- (M4 swaps in signed URLs) and is null when the subject hid themselves from the directory and the
-- viewer (auth.uid()) is neither the subject nor holds member.access.manage for the subject's chapter.
create function internal.person_ref(p_uid uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', m.user_id,
    'displayName', internal.loc(m.display_name_en, m.display_name_bg),
    'avatarUrl', case
      when m.avatar_path is null then null
      when m.show_in_directory or m.user_id = (select auth.uid())
           or internal.can_for((select auth.uid()), 'member.access.manage', pg_catalog.jsonb_build_object('chapterId', m.chapter_id), internal.now())
        then m.avatar_path
      else null end)
    from public.members m where m.user_id = p_uid
$$;

-- Member-lock hook registry: domains insert rows from their own band; set_member_status calls
-- run_member_lock_hooks(uid) on suspend and expel. The registry is empty in the foundation.
create table internal.member_lock_hooks (
  fn regproc primary key
);
revoke all on internal.member_lock_hooks from public, anon, authenticated, service_role;

create function internal.run_member_lock_hooks(p_uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select h.fn from internal.member_lock_hooks h order by h.fn::text loop
    execute format('select %s(%L::uuid)', r.fn, p_uid);
  end loop;
end $$;

revoke all on function internal.default_notification_prefs(), internal.valid_notification_categories(jsonb),
  internal.notify_users(uuid[], text, text, jsonb, jsonb, uuid, text, uuid),
  internal.audience_with_permission(text, uuid), internal.person_ref(uuid), internal.run_member_lock_hooks(uuid)
  from public, anon, authenticated;
