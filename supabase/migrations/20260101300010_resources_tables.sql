-- Resources (M3.3): tables of the library, the upload staging area, the download counter and the
-- ritual download log. Owned by the resources item (band 30); no other item touches these objects.
--
-- All tables: RLS enabled and forced, SELECT only for authenticated (policies in …300030), no grant at
-- all for anon. Every write goes through the RPCs in …300050 and …300060 (definer functions).
--
-- resources.updated_at is set explicitly by the RPCs (internal.now()) and NOT by the touch trigger:
-- a download must never move it, and the update RPC decides when a change counts as an edit.
-- resource_download_counts holds the counter outside `resources` on purpose: the commit-time audit
-- guard on `resources` (…300020) would otherwise demand an audit row for every download.

create table public.resources (
  id                    uuid primary key default pg_catalog.gen_random_uuid(),
  title_en              text not null default '',
  title_bg              text not null default '',
  description_en        text not null default '',
  description_bg        text not null default '',
  -- server-computed only (internal.resource_translation_status); TranslationState values
  translation_status_en text not null default 'missing' check (translation_status_en in ('missing', 'needs_review', 'reviewed')),
  translation_status_bg text not null default 'missing' check (translation_status_bg in ('missing', 'needs_review', 'reviewed')),
  category              text not null check (category in ('new_members', 'meetings', 'events', 'policies', 'leadership', 'rituals', 'forms', 'branding')),
  language              text not null check (language in ('en', 'bg', 'both')),
  file_type             text not null check (file_type in ('pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'svg', 'zip', 'mp4', 'txt')),
  file_name             text not null check (char_length(file_name) between 1 and 200 and file_name !~ '[/\\[:cntrl:]]'),
  file_size             bigint not null check (file_size between 1 and 524288000),
  content_type          text not null,
  checksum_sha256       text,
  version               text not null check (version ~ '^\d{1,3}(\.\d{1,3}){0,2}$'),
  chapter_id            uuid references public.chapters (id) on delete restrict,   -- null = national
  visibility            text not null default 'all_members' check (visibility in ('all_members', 'leadership')),
  status                text not null default 'active' check (status in ('active', 'archived')),
  storage_bucket        text not null default 'resources',
  storage_path          text not null unique,
  uploaded_by           uuid not null references public.members (user_id) on delete restrict,
  created_at            timestamptz not null default internal.now(),
  updated_at            timestamptz not null default internal.now(),
  archived_at           timestamptz,
  -- the title limit equals app.limits LIMIT_TITLE (160); RPCs use app.limit('LIMIT_TITLE')
  constraint resources_title_present check (btrim(title_en) <> '' or btrim(title_bg) <> ''),
  constraint resources_title_length check (char_length(title_en) <= 160 and char_length(title_bg) <= 160),
  constraint resources_description_length check (char_length(description_en) <= 5000 and char_length(description_bg) <= 5000),
  constraint resources_archived_consistent check ((status = 'archived') = (archived_at is not null)),
  search_text           text generated always as (
    lower(title_en || ' ' || title_bg || ' ' || description_en || ' ' || description_bg || ' ' || file_name)) stored
);
comment on table public.resources is 'PII: resource library metadata; only uploaded_by is personal. Storage columns are never granted to authenticated.';
create index resources_chapter_status_category_idx on public.resources (chapter_id, status, category);
create index resources_status_updated_idx on public.resources (status, updated_at desc);
create index resources_uploaded_by_idx on public.resources (uploaded_by);
create index resources_search_trgm_idx on public.resources using gin (search_text extensions.gin_trgm_ops);

create table public.resource_download_counts (
  resource_id    uuid primary key references public.resources (id) on delete cascade,
  download_count bigint not null default 0 check (download_count >= 0)
);
comment on table public.resource_download_counts is 'Download counter per resource, kept outside resources so a download needs no audit row (a counter, not an administrative record).';

-- Staging reservation: lets the storage INSERT policy authorize a path before the resource exists.
-- reserved_resource_id is pre-allocated for the new resource (it appears in the path); resource_id is set
-- when the upload is consumed. Operational scratch data, written only by RPCs, not audit-registered.
create table public.resource_uploads (
  id                   uuid primary key default pg_catalog.gen_random_uuid(),
  uploaded_by          uuid not null references public.members (user_id) on delete restrict,
  chapter_id           uuid references public.chapters (id) on delete restrict,   -- null = national
  reserved_resource_id uuid not null,
  storage_path         text not null unique,
  file_name            text not null,
  file_type            text not null,
  declared_size        bigint not null,
  created_at           timestamptz not null default internal.now(),
  consumed_at          timestamptz,
  resource_id          uuid references public.resources (id) on delete set null
);
comment on table public.resource_uploads is 'PII: upload reservations (who is about to put which file where). Own rows only.';
create index resource_uploads_uploaded_by_idx on public.resource_uploads (uploaded_by, consumed_at);
create index resource_uploads_chapter_idx on public.resource_uploads (chapter_id);
create index resource_uploads_resource_idx on public.resource_uploads (resource_id);

-- Ritual downloads only, so a leaked copy can be traced to the reader. Immutable.
create table public.resource_download_log (
  id            bigint generated always as identity primary key,
  resource_id   uuid not null references public.resources (id) on delete restrict,
  user_id       uuid not null references public.members (user_id) on delete restrict,
  chapter_id    uuid references public.chapters (id) on delete restrict,   -- the resource's chapter, null = national
  downloaded_at timestamptz not null default internal.now(),
  watermarked   boolean not null default true
);
comment on table public.resource_download_log is 'PII+MINORS: who downloaded which ritual, and when. Append-only; readable by audit readers only.';
create index resource_download_log_resource_idx on public.resource_download_log (resource_id, downloaded_at desc);
create index resource_download_log_user_idx on public.resource_download_log (user_id);
create index resource_download_log_chapter_idx on public.resource_download_log (chapter_id);

create trigger resource_download_log_no_update before update or delete on public.resource_download_log
  for each row execute function internal.deny_mutation();
create trigger resource_download_log_no_truncate before truncate on public.resource_download_log
  for each statement execute function internal.deny_mutation();

alter table public.resources enable row level security;
alter table public.resources force row level security;
alter table public.resource_download_counts enable row level security;
alter table public.resource_download_counts force row level security;
alter table public.resource_uploads enable row level security;
alter table public.resource_uploads force row level security;
alter table public.resource_download_log enable row level security;
alter table public.resource_download_log force row level security;

-- Column grants: everything except the storage coordinates, the content type and the checksum.
grant select (id, title_en, title_bg, description_en, description_bg, translation_status_en, translation_status_bg,
              category, language, file_type, file_name, file_size, version, chapter_id, visibility, status,
              uploaded_by, created_at, updated_at, archived_at, search_text)
  on public.resources to authenticated;
grant select on public.resource_download_counts, public.resource_uploads, public.resource_download_log to authenticated;
