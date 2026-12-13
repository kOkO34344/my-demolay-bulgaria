-- Identity core: members, member_private, member_consents, parent_child_links, member_status_events.
-- One status column: members.status in (pending, active, suspended, expelled). Locked accounts hold
-- zero grants, evaluated live (…000070). Writes only through RPCs (…000110/…000120 and the domain
-- items); members_guard and the deferred require_audit trigger (…000080) are the second layers.

create table public.members (
  user_id           uuid primary key references auth.users (id) on delete restrict,
  username          extensions.citext not null unique check (position('@' in username::text) = 0),
  first_name_en     text not null check (char_length(first_name_en) between 1 and 80),
  first_name_bg     text not null check (char_length(first_name_bg) between 1 and 80),
  last_name_en      text not null check (char_length(last_name_en) between 1 and 80),
  last_name_bg      text not null check (char_length(last_name_bg) between 1 and 80),
  display_name_en   text not null,
  display_name_bg   text not null,
  avatar_path       text,
  member_type       text not null check (member_type in ('active', 'senior', 'advisor', 'parent')),
  status            text not null default 'pending' check (status in ('pending', 'active', 'suspended', 'expelled')),
  status_reason     text,
  status_changed_at timestamptz,
  status_changed_by uuid,
  dem_id            text check (dem_id is null or member_type <> 'parent'),
  chapter_id        uuid not null references public.chapters (id) on delete restrict,
  joined_at         date,
  bio               text check (bio is null or char_length(bio) <= 1000),
  show_in_directory boolean not null default true,
  allow_messages    boolean not null default true,
  last_login_at     timestamptz,
  is_fictional      boolean not null default false,
  created_at        timestamptz not null default internal.now(),
  updated_at        timestamptz not null default internal.now()
);
create unique index members_dem_id_key on public.members (upper(dem_id)) where dem_id is not null;
create index members_chapter_status_idx on public.members (chapter_id, status);
create index members_status_idx on public.members (status);
comment on table public.members is 'PII+MINORS: member profiles. Column-level SELECT only; dem_id, status_reason, bio and last_login_at are never granted.';

create table public.member_private (
  user_id    uuid primary key references public.members (user_id) on delete restrict,
  email      extensions.citext,
  phone      text,
  birth_date date,
  address    text check (address is null or char_length(address) <= 300),
  created_at timestamptz not null default internal.now(),
  updated_at timestamptz not null default internal.now()
);
comment on table public.member_private is 'PII+MINORS: contact data and date of birth. Own row only; email and phone are written only by sync_member_contact.';

-- Append-only evidence ---------------------------------------------------------------------------
create table public.member_consents (
  id          uuid primary key default extensions.gen_random_uuid(),
  user_id     uuid not null references public.members (user_id) on delete restrict,
  kind        text not null check (kind in ('privacy', 'terms', 'photo')),
  version     text not null check (char_length(version) between 1 and 40),
  granted     boolean not null default true,
  accepted_at timestamptz not null default internal.now(),
  created_at  timestamptz not null default internal.now()
);
create index member_consents_user_idx on public.member_consents (user_id, kind, accepted_at desc);
comment on table public.member_consents is 'PII: consent evidence (append-only).';

create table public.member_status_events (
  id          uuid primary key default extensions.gen_random_uuid(),
  user_id     uuid not null references public.members (user_id) on delete restrict,
  from_status text,
  to_status   text not null check (to_status in ('pending', 'active', 'suspended', 'expelled')),
  reason      text,
  actor_id    uuid,
  request_id  uuid,
  at          timestamptz not null default internal.now(),
  created_at  timestamptz not null default internal.now()
);
create index member_status_events_user_idx on public.member_status_events (user_id, at desc);
comment on table public.member_status_events is 'PII: account status history (append-only).';

-- Append-only: UPDATE always raises; DELETE only through erase_pending_member (owner role, pending member).
create function internal.evidence_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_uid uuid;
  v_status text;
begin
  if tg_op = 'DELETE' and current_user in ('postgres', 'supabase_admin') then
    v_uid := old.user_id;
    select m.status into v_status from public.members m where m.user_id = v_uid;
    if v_status = 'pending' then
      return old;
    end if;
  end if;
  raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
end $$;

create trigger member_consents_append_only before update or delete on public.member_consents
  for each row execute function internal.evidence_guard();
create trigger member_status_events_append_only before update or delete on public.member_status_events
  for each row execute function internal.evidence_guard();

-- Links between a parent and a child -------------------------------------------------------------
create table public.parent_child_links (
  id               uuid primary key default extensions.gen_random_uuid(),
  parent_id        uuid not null references public.members (user_id) on delete restrict,
  child_id         uuid not null references public.members (user_id) on delete restrict,
  child_chapter_id uuid references public.chapters (id) on delete restrict,
  source           text not null check (source ~ '^[a-z_]{1,40}$'),
  created_at       timestamptz not null default internal.now(),
  ended_at         timestamptz,
  created_by       uuid,
  check (parent_id <> child_id)
);
create unique index parent_child_links_open_key on public.parent_child_links (parent_id, child_id) where ended_at is null;
create index parent_child_links_parent_idx on public.parent_child_links (parent_id);
create index parent_child_links_child_idx on public.parent_child_links (child_id);
create index parent_child_links_chapter_idx on public.parent_child_links (child_chapter_id);
comment on table public.parent_child_links is 'PII+MINORS: guardianship links. A child never reads guardians from this table.';

create function internal.parent_child_links_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_parent public.members%rowtype;
  v_child public.members%rowtype;
begin
  if tg_op = 'INSERT' then
    select * into v_parent from public.members m where m.user_id = new.parent_id;
    select * into v_child from public.members m where m.user_id = new.child_id;
    if v_parent.user_id is null or v_parent.member_type <> 'parent' or v_parent.status not in ('pending', 'active') then
      raise exception using errcode = 'PT422', message = 'dbCore.errors.invalidLink', detail = 'parent';
    end if;
    if v_child.user_id is null or v_child.member_type = 'parent' or v_child.status <> 'active' then
      raise exception using errcode = 'PT422', message = 'dbCore.errors.invalidLink', detail = 'child';
    end if;
    new.child_chapter_id := v_child.chapter_id;
    return new;
  end if;
  -- UPDATE: only ended_at may change, once.
  if (new.id, new.parent_id, new.child_id, new.child_chapter_id, new.source, new.created_at, new.created_by)
     is distinct from (old.id, old.parent_id, old.child_id, old.child_chapter_id, old.source, old.created_at, old.created_by)
     or (old.ended_at is not null and new.ended_at is distinct from old.ended_at) then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  return new;
end $$;

create trigger parent_child_links_guard before insert or update on public.parent_child_links
  for each row execute function internal.parent_child_links_guard();

-- members guards ----------------------------------------------------------------------------------
-- BEFORE UPDATE rejects changes to the protected columns unless the session user is the migration
-- owner (definer RPC path). There is no session-settable GUC to spoof. authenticated has no UPDATE
-- grant at all; this is the second layer.
create function internal.members_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('postgres', 'supabase_admin')
     and (new.status, new.chapter_id, new.member_type, new.dem_id, new.username, new.user_id)
         is distinct from (old.status, old.chapter_id, old.member_type, old.dem_id, old.username, old.user_id) then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'protected_column';
  end if;
  return new;
end $$;

create trigger members_guard before update on public.members
  for each row execute function internal.members_guard();
create trigger members_touch before update on public.members
  for each row execute function internal.touch_updated_at();
create trigger member_private_touch before update on public.member_private
  for each row execute function internal.touch_updated_at();

-- Hard deletes are refused, except erase_pending_member (owner role, pending members only).
create function internal.members_delete_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('postgres', 'supabase_admin') and old.status = 'pending' then
    return old;
  end if;
  raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
end $$;
create trigger members_no_delete before delete on public.members
  for each row execute function internal.members_delete_guard();

-- Keeps the denormalized member_chapter_id columns of the assignment tables in sync (…000060).
create function internal.members_chapter_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.role_assignments set member_chapter_id = new.chapter_id where user_id = new.user_id;
  update public.special_assignments set member_chapter_id = new.chapter_id where user_id = new.user_id;
  update public.parent_child_links set child_chapter_id = new.chapter_id where child_id = new.user_id;
  return new;
end $$;

-- Safe username: lower-case transliterated first.last plus a numeric suffix until unique. Never the
-- email, never containing '@' (bug 2).
create function internal.new_username(p_first text, p_last text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_map constant jsonb := '{"а":"a","б":"b","в":"v","г":"g","д":"d","е":"e","ж":"zh","з":"z","и":"i","й":"y","к":"k","л":"l","м":"m","н":"n","о":"o","п":"p","р":"r","с":"s","т":"t","у":"u","ф":"f","х":"h","ц":"ts","ч":"ch","ш":"sh","щ":"sht","ъ":"a","ь":"y","ю":"yu","я":"ya"}'::jsonb;
  v_name text := '';
  v_ch text;
  v_base text;
  v_candidate text;
  v_n int := 0;
begin
  foreach v_ch in array regexp_split_to_array(lower(coalesce(p_first, '') || '.' || coalesce(p_last, '')), '') loop
    v_name := v_name || coalesce(v_map ->> v_ch, v_ch);
  end loop;
  v_base := regexp_replace(regexp_replace(v_name, '[^a-z0-9.]', '', 'g'), '\.{2,}', '.', 'g');
  v_base := btrim(v_base, '.');
  if v_base = '' then
    v_base := 'member';
  end if;
  v_candidate := v_base;
  while exists (select 1 from public.members m where m.username = v_candidate::extensions.citext) loop
    v_n := v_n + 1;
    v_candidate := v_base || v_n::text;
  end loop;
  return v_candidate;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array['members', 'member_private', 'member_consents', 'member_status_events', 'parent_child_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

revoke all on function internal.evidence_guard(), internal.parent_child_links_guard(), internal.members_guard(),
  internal.members_delete_guard(), internal.members_chapter_sync(), internal.new_username(text, text)
  from public, anon, authenticated;
