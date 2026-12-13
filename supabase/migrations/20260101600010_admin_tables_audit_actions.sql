-- Admin item (band 60): the registry import tables, the audit action codes the item adds, and the
-- commit-time audit guards of the registry tables. The assignment and mapping tables belong to the
-- foundation (…000060); this file adds nothing to them.
--
-- Registry data classes: registry_import_rows holds names and birth dates of the staged CSV and has no
-- grant and no policy (only definer RPCs read it; purged 30 days after apply or on discard).
-- registry_people keeps no names and no birth dates, only the identity_key hash.

insert into app.audit_actions (code) values
  ('sync.validated'),
  ('sync.failed'),
  ('sync.discarded')
on conflict do nothing;

create table public.registry_imports (
  id           uuid primary key default extensions.gen_random_uuid(),
  filename     text not null check (char_length(filename) between 1 and 200),
  file_sha256  text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  source       text not null default 'di_csv',
  uploaded_by  uuid,
  uploaded_at  timestamptz not null default internal.now(),
  status       text not null default 'staging' check (status in ('staging', 'validated', 'applying', 'applied', 'failed', 'discarded')),
  row_count    int not null check (row_count between 0 and 5000),
  plan_hash    text,
  counts       jsonb not null default '{}',
  errors       jsonb not null default '[]',
  applied_by   uuid,
  applied_at   timestamptz,
  purge_after  timestamptz,
  created_at   timestamptz not null default internal.now()
);
-- Only one import is open at a time (no read-then-write race).
create unique index registry_imports_one_open on public.registry_imports ((true)) where status in ('staging', 'validated', 'applying');
create index registry_imports_uploaded_at_idx on public.registry_imports (uploaded_at desc);
create index registry_imports_sha_idx on public.registry_imports (file_sha256);
comment on table public.registry_imports is 'PII: one row per registry (DI CSV) import. Only the file name and SHA-256 are kept, never the file.';

create table public.registry_import_rows (
  import_id             uuid not null references public.registry_imports (id) on delete cascade,
  row_no                int not null check (row_no >= 1),
  external_ref          text not null check (char_length(external_ref) between 1 and 80),
  dem_id                text not null check (char_length(dem_id) between 1 and 40),
  first_name            text not null check (char_length(first_name) between 1 and 80),
  last_name             text not null check (char_length(last_name) between 1 and 80),
  birth_date            date not null,
  chapter_code          text not null check (char_length(chapter_code) between 1 and 32),
  position_code         text check (position_code is null or char_length(position_code) between 1 and 80),
  position_title_en     text check (position_title_en is null or char_length(position_title_en) <= 160),
  position_title_bg     text check (position_title_bg is null or char_length(position_title_bg) <= 160),
  member_type           text not null check (member_type in ('active', 'senior', 'advisor')),
  parental_consent_date date,
  registry_status       text not null check (registry_status in ('active', 'left')),
  identity_key          bytea,
  plan_action           text check (plan_action is null or plan_action in ('import', 'update', 'unchanged', 'skip', 'left')),
  plan                  jsonb,
  matched_user_id       uuid,
  primary key (import_id, row_no)
);
create index registry_import_rows_dem_idx on public.registry_import_rows (import_id, dem_id);
comment on table public.registry_import_rows is 'PII+MINORS: staged registry rows (names, birth dates). No grant, no policy: definer RPCs only. Email, phone and address are never staged.';

create table public.registry_chapter_codes (
  code        text primary key check (code ~ '^[A-Z0-9_-]{2,32}$'),
  chapter_id  uuid not null references public.chapters (id) on delete restrict,
  created_by  uuid,
  created_at  timestamptz not null default internal.now()
);
create index registry_chapter_codes_chapter_idx on public.registry_chapter_codes (chapter_id);
comment on table public.registry_chapter_codes is 'Registry chapter code to chapter (reference data).';

create table public.registry_people (
  dem_id              text primary key,
  external_ref        text not null,
  chapter_code        text not null,
  chapter_id          uuid references public.chapters (id) on delete restrict,
  member_type         text not null check (member_type in ('active', 'senior', 'advisor')),
  position_code       text,
  position_title_en   text,
  position_title_bg   text,
  position_level      text check (position_level is null or position_level in ('chapter', 'national')),
  position_chapter_id uuid references public.chapters (id) on delete restrict,
  registry_status     text not null check (registry_status in ('active', 'left')),
  -- sha256(dem_id || '|' || birth_date || '|' || lower(normalized last name)); never returned by an RPC
  identity_key        bytea not null,
  first_seen_import   uuid not null references public.registry_imports (id) on delete restrict,
  last_seen_import    uuid not null references public.registry_imports (id) on delete restrict,
  imported_at         timestamptz not null default internal.now(),
  created_at          timestamptz not null default internal.now()
);
create index registry_people_position_idx on public.registry_people (position_code);
create index registry_people_chapter_idx on public.registry_people (chapter_id);
create index registry_people_position_chapter_idx on public.registry_people (position_chapter_id);
create index registry_people_first_seen_idx on public.registry_people (first_seen_import);
create index registry_people_last_seen_idx on public.registry_people (last_seen_import);
comment on table public.registry_people is 'PII: who the registry says holds which position. No names, no birth dates, no contact data; identity_key is a hash.';

create table public.registry_import_changes (
  id           uuid primary key default extensions.gen_random_uuid(),
  import_id    uuid not null references public.registry_imports (id) on delete cascade,
  user_id      uuid not null,
  kind         text not null check (kind in ('position', 'role')),
  from_code    text,
  to_code      text,
  from_role    text,
  to_role      text,
  scope_level  text,
  chapter_ids  uuid[],
  mapping_id   uuid references public.position_role_mappings (id) on delete set null,
  created_at   timestamptz not null default internal.now()
);
create index registry_import_changes_import_idx on public.registry_import_changes (import_id);
create index registry_import_changes_user_idx on public.registry_import_changes (user_id);
create index registry_import_changes_mapping_idx on public.registry_import_changes (mapping_id);
comment on table public.registry_import_changes is 'PII: position and role changes an applied import made.';

create table public.registry_exceptions (
  id                    uuid primary key default extensions.gen_random_uuid(),
  import_id             uuid references public.registry_imports (id) on delete cascade,
  kind                  text not null check (kind in ('unmapped_position', 'duplicate_member', 'unknown_chapter', 'conflict',
                                                      'left_registry', 'missing_consent', 'identity_mismatch')),
  external_ref          text not null,
  dem_id                text,
  position_code         text,
  chapter_code          text,
  details               jsonb not null,
  status                text not null default 'open' check (status in ('open', 'resolved', 'ignored')),
  resolution_action     text check (resolution_action is null
                                    or resolution_action in ('map_position', 'merge_records', 'assign_chapter', 'accept_external', 'keep_local', 'manual')),
  resolution_note       text check (resolution_note is null or char_length(resolution_note) between 1 and 1000),
  resolved_by           uuid,
  resolved_at           timestamptz,
  resolution_mapping_id uuid references public.position_role_mappings (id) on delete set null,
  created_at            timestamptz not null default internal.now(),
  -- open if and only if every resolution column is empty
  check ((status = 'open' and resolution_action is null and resolution_note is null and resolved_by is null
          and resolved_at is null and resolution_mapping_id is null)
      or (status <> 'open' and resolution_note is not null and resolved_by is not null and resolved_at is not null))
);
create unique index registry_exceptions_open_key on public.registry_exceptions (kind, external_ref) where status = 'open';
create index registry_exceptions_status_idx on public.registry_exceptions (status, created_at desc);
create index registry_exceptions_import_idx on public.registry_exceptions (import_id);
create index registry_exceptions_mapping_idx on public.registry_exceptions (resolution_mapping_id);
comment on table public.registry_exceptions is 'PII: registry import exceptions queue. details may name a position or chapter code, never an e-mail or phone.';

do $$
declare
  t text;
begin
  foreach t in array array['registry_imports', 'registry_import_rows', 'registry_chapter_codes', 'registry_people',
                           'registry_import_changes', 'registry_exceptions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

-- Commit-time audit guards ------------------------------------------------------------------------
select internal.register_require_audit('public.registry_imports', 'sync_job', 'id',
  array['sync.started', 'sync.completed', 'sync.failed', 'sync.discarded', 'sync.validated']);
select internal.register_require_audit('public.registry_exceptions', 'sync_exception', 'id',
  array['sync.exception_resolved', 'sync.exception_ignored']);
select internal.register_require_audit('public.registry_chapter_codes', 'sync_exception', 'code',
  array['sync.exception_resolved']);

-- Open exceptions are raised in bulk by validate, apply and reapply (each of which writes its own
-- audit rows, but never one per exception). Only a decision on an exception (open to resolved or
-- ignored) is guarded, so the guard fires on that transition alone.
drop trigger require_audit on public.registry_exceptions;
create constraint trigger require_audit after update on public.registry_exceptions
  deferrable initially deferred for each row
  when (old.status = 'open' and new.status <> 'open')
  execute function internal.require_audit();
