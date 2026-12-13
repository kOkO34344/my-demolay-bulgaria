-- Role assignments, special assignments and position-to-role mappings: tables, triggers and read
-- policies only. The admin item (band 60) adds the RPCs, *_v views and escalation functions.
-- Policies on these tables never join members (RLS recursion): they use the denormalized,
-- trigger-maintained member_chapter_id.

create table public.position_role_mappings (
  id                uuid primary key default extensions.gen_random_uuid(),
  position_code     text not null check (char_length(position_code) between 1 and 80),
  position_title_en text not null default '',
  position_title_bg text not null default '',
  role              text references app.roles (code),
  scope_level       text not null default 'chapter' check (scope_level in ('chapter', 'multi_chapter', 'national', 'system')),
  priority          int not null default 100 check (priority between 0 and 1000),
  active            boolean not null default true,
  notes             text check (notes is null or char_length(notes) <= 500),
  created_at        timestamptz not null default internal.now(),
  updated_at        timestamptz not null default internal.now(),
  updated_by        uuid,
  check (role is distinct from 'sysadmin')
);
create unique index position_role_mappings_active_key on public.position_role_mappings (position_code, priority) where active;
create index position_role_mappings_role_idx on public.position_role_mappings (role);
comment on table public.position_role_mappings is 'Reference: imported position code to application role (ritual offices map to no role).';

create table public.role_assignments (
  id                uuid primary key default extensions.gen_random_uuid(),
  user_id           uuid not null references public.members (user_id) on delete restrict,
  role              text not null references app.roles (code),
  scope_level       text not null check (scope_level in ('self', 'chapter', 'multi_chapter', 'national', 'system')),
  chapter_ids       uuid[],
  member_chapter_id uuid references public.chapters (id) on delete restrict,
  source            text not null check (source in ('mapping', 'manual')),
  mapping_id        uuid references public.position_role_mappings (id) on delete restrict,
  assigned_by       uuid,
  reason            text,
  started_at        timestamptz not null default internal.now(),
  ended_at          timestamptz,
  ended_by          uuid,
  ended_reason      text,
  import_id         uuid,
  created_at        timestamptz not null default internal.now(),
  check ((scope_level = 'chapter' and cardinality(chapter_ids) = 1)
      or (scope_level = 'multi_chapter' and cardinality(chapter_ids) >= 1)
      or (scope_level in ('self', 'national', 'system') and chapter_ids is null)),
  check (mapping_id is null or source = 'mapping')
);
create unique index role_assignments_open_mapping_key on public.role_assignments (user_id) where source = 'mapping' and ended_at is null;
create unique index role_assignments_open_manual_key on public.role_assignments (user_id, role) where source = 'manual' and ended_at is null;
create index role_assignments_user_idx on public.role_assignments (user_id, ended_at);
create index role_assignments_role_idx on public.role_assignments (role);
create index role_assignments_member_chapter_idx on public.role_assignments (member_chapter_id);
create index role_assignments_mapping_idx on public.role_assignments (mapping_id);
comment on table public.role_assignments is 'PII: who holds which role, at which scope. Immutable except ended_*.';

create table public.special_assignments (
  id                uuid primary key default extensions.gen_random_uuid(),
  user_id           uuid not null references public.members (user_id) on delete restrict,
  permission        text not null references app.permissions (code),
  scope_level       text not null check (scope_level in ('self', 'chapter', 'multi_chapter', 'national', 'system')),
  chapter_ids       uuid[],
  member_chapter_id uuid references public.chapters (id) on delete restrict,
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  assigned_by       uuid,
  reason            text,
  revoked_at        timestamptz,
  revoked_by        uuid,
  revoked_reason    text,
  created_at        timestamptz not null default internal.now(),
  check (ends_at > starts_at),
  check ((scope_level = 'chapter' and cardinality(chapter_ids) = 1)
      or (scope_level = 'multi_chapter' and cardinality(chapter_ids) >= 1)
      or (scope_level in ('self', 'national', 'system') and chapter_ids is null))
);
create index special_assignments_user_idx on public.special_assignments (user_id);
create index special_assignments_permission_idx on public.special_assignments (permission);
create index special_assignments_member_chapter_idx on public.special_assignments (member_chapter_id);
comment on table public.special_assignments is 'PII: time-boxed extra permissions. Immutable except revoked_*; only allowlisted permissions.';

-- Denormalized chapter, filled before insert from the member row ------------------------------------
create function internal.assignment_member_chapter() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select m.chapter_id into new.member_chapter_id from public.members m where m.user_id = new.user_id;
  return new;
end $$;

-- chapter_ids hold real chapters (an array column cannot carry a foreign key).
create function internal.assignment_chapters_exist() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.chapter_ids is not null and exists (
       select 1 from unnest(new.chapter_ids) c where not exists (select 1 from public.chapters ch where ch.id = c)) then
    raise exception using errcode = 'PT422', message = 'dbCore.errors.invalidScope', detail = 'chapterIds';
  end if;
  return new;
end $$;

-- Special assignments: allowlisted permission, bounded duration.
create function internal.special_assignment_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.special_assignable_permissions p where p.permission = new.permission) then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'permission_not_assignable';
  end if;
  if new.ends_at > new.starts_at + make_interval(days => app.limit('SPECIAL_MAX_DAYS')) then
    raise exception using errcode = 'PT422', message = 'dbCore.errors.invalidDuration', detail = 'endsAt';
  end if;
  return new;
end $$;

-- Immutability: role_assignments change only ended_* (once); special_assignments only revoked_* (once).
create function internal.role_assignments_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  if (new.id, new.user_id, new.role, new.scope_level, new.chapter_ids, new.source, new.mapping_id, new.assigned_by,
      new.reason, new.started_at, new.import_id, new.created_at)
     is distinct from
     (old.id, old.user_id, old.role, old.scope_level, old.chapter_ids, old.source, old.mapping_id, old.assigned_by,
      old.reason, old.started_at, old.import_id, old.created_at)
     or (old.ended_at is not null and (new.ended_at, new.ended_by, new.ended_reason)
         is distinct from (old.ended_at, old.ended_by, old.ended_reason)) then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  return new;
end $$;

create function internal.special_assignments_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  if (new.id, new.user_id, new.permission, new.scope_level, new.chapter_ids, new.starts_at, new.ends_at, new.assigned_by,
      new.reason, new.created_at)
     is distinct from
     (old.id, old.user_id, old.permission, old.scope_level, old.chapter_ids, old.starts_at, old.ends_at, old.assigned_by,
      old.reason, old.created_at)
     or (old.revoked_at is not null and (new.revoked_at, new.revoked_by, new.revoked_reason)
         is distinct from (old.revoked_at, old.revoked_by, old.revoked_reason)) then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  return new;
end $$;

create trigger role_assignments_member_chapter before insert on public.role_assignments
  for each row execute function internal.assignment_member_chapter();
create trigger role_assignments_chapters_exist before insert on public.role_assignments
  for each row execute function internal.assignment_chapters_exist();
create trigger role_assignments_immutable before update or delete on public.role_assignments
  for each row execute function internal.role_assignments_immutable();

create trigger special_assignments_member_chapter before insert on public.special_assignments
  for each row execute function internal.assignment_member_chapter();
create trigger special_assignments_chapters_exist before insert on public.special_assignments
  for each row execute function internal.assignment_chapters_exist();
create trigger special_assignments_guard before insert on public.special_assignments
  for each row execute function internal.special_assignment_guard();
create trigger special_assignments_immutable before update or delete on public.special_assignments
  for each row execute function internal.special_assignments_immutable();

create trigger position_role_mappings_touch before update on public.position_role_mappings
  for each row execute function internal.touch_updated_at();

-- The members chapter trigger (…000050) can now be attached.
create trigger members_chapter_sync after update of chapter_id on public.members
  for each row when (old.chapter_id is distinct from new.chapter_id) execute function internal.members_chapter_sync();

do $$
declare
  t text;
begin
  foreach t in array array['position_role_mappings', 'role_assignments', 'special_assignments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

revoke all on function internal.assignment_member_chapter(), internal.assignment_chapters_exist(),
  internal.special_assignment_guard(), internal.role_assignments_immutable(),
  internal.special_assignments_immutable() from public, anon, authenticated;
