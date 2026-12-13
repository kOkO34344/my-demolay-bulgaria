-- Content (M3.1), tables. Every table: RLS enabled and forced, no write grant to anyone but the owner
-- (writes happen only inside the definer RPCs of …100070 to …100100), indexed foreign keys.
-- updated_at is set explicitly by the RPCs. Enums are text plus check.

-- Reference: ANNOUNCEMENT_TRANSITIONS (apps/member/src/auth/policy.ts). Read only by definer code,
-- so there is no grant and no policy for authenticated or anon.
create table public.post_transitions (
  action        text primary key check (action in ('edit', 'submit', 'withdraw', 'publish', 'return_to_draft', 'archive', 'restore')),
  from_statuses text[] not null check (cardinality(from_statuses) > 0),
  to_status     text check (to_status in ('draft', 'submitted', 'published', 'archived'))
);
comment on table public.post_transitions is 'Reference data: the announcement workflow (ANNOUNCEMENT_TRANSITIONS). Definer code only.';
insert into public.post_transitions (action, from_statuses, to_status) values
  ('edit',            array['draft', 'submitted', 'published'], null),
  ('submit',          array['draft'],                           'submitted'),
  ('withdraw',        array['submitted'],                       'draft'),
  ('publish',         array['draft', 'submitted'],              'published'),
  ('return_to_draft', array['submitted'],                       'draft'),
  ('archive',         array['published'],                       'archived'),
  ('restore',         array['archived'],                        'draft');

create table public.posts (
  id                  uuid primary key default extensions.gen_random_uuid(),
  status              text not null default 'draft' check (status in ('draft', 'submitted', 'published', 'archived')),
  audience_scope      text not null check (audience_scope in ('national', 'europe', 'chapter', 'multi_chapter')),
  audience_visibility text not null default 'all_members' check (audience_visibility in ('all_members', 'leadership')),
  chapter_ids         uuid[] not null default '{}',
  chapter_id          uuid references public.chapters (id) on delete restrict,
  pinned              boolean not null default false,
  author_id           uuid not null references public.members (user_id) on delete restrict,
  reviewer_id         uuid references public.members (user_id) on delete restrict,
  review_note         text check (review_note is null or char_length(review_note) <= 1000),
  public_requested    boolean not null default false,
  public_approved_by  uuid references public.members (user_id) on delete restrict,
  public_approved_at  timestamptz,
  public_slug         text unique check (public_slug is null or public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  submitted_at        timestamptz,
  published_at        timestamptz,
  archived_at         timestamptz,
  created_at          timestamptz not null default internal.now(),
  updated_at          timestamptz not null default internal.now(),
  constraint posts_audience_shape check (
       (audience_scope in ('national', 'europe') and cardinality(chapter_ids) = 0 and chapter_id is null)
    or (audience_scope = 'chapter' and cardinality(chapter_ids) = 1 and chapter_id = chapter_ids[1])
    or (audience_scope = 'multi_chapter' and cardinality(chapter_ids) >= 2 and chapter_id is null)),
  constraint posts_public_needs_all_members check (not public_requested or audience_visibility = 'all_members'),
  constraint posts_signoff_pair check ((public_approved_by is null) = (public_approved_at is null)),
  constraint posts_signoff_published check (public_approved_by is null or (status = 'published' and public_requested)),
  constraint posts_status_dates check (
       (status <> 'submitted' or submitted_at is not null)
   and (status <> 'published' or published_at is not null)
   and (status <> 'archived' or archived_at is not null)),
  constraint posts_pinned_not_archived check (not (pinned and status = 'archived'))
);
comment on table public.posts is 'PII: announcements. Authorship and approvals are personal data and bodies may name minors. Writes only through the content RPCs.';
create index posts_status_published_idx on public.posts (status, published_at desc);
create index posts_feed_idx on public.posts (pinned desc, published_at desc) where status = 'published';
create index posts_chapter_ids_idx on public.posts using gin (chapter_ids);
create index posts_author_idx on public.posts (author_id, updated_at desc);
create index posts_chapter_idx on public.posts (chapter_id);
create index posts_reviewer_idx on public.posts (reviewer_id);
create index posts_public_approved_by_idx on public.posts (public_approved_by);

create table public.post_translations (
  post_id    uuid not null references public.posts (id) on delete cascade,
  locale     text not null check (locale in ('en', 'bg')),
  title      text not null default '' check (char_length(title) <= 160),
  summary    text not null default '' check (char_length(summary) <= 300),
  body       text not null default '' check (char_length(body) <= 20000),
  state      text not null default 'missing' check (state in ('missing', 'needs_review', 'reviewed')),
  updated_at timestamptz not null default internal.now(),
  primary key (post_id, locale),
  -- a row exists only for a language with text
  constraint post_translations_has_text check (char_length(btrim(title)) + char_length(btrim(summary)) + char_length(btrim(body)) > 0)
);
comment on table public.post_translations is 'PII: the plain text of an announcement per language (bodies may name minors).';
create index post_translations_title_trgm on public.post_translations using gin (title extensions.gin_trgm_ops);

create table public.post_photos (
  id           uuid primary key,
  post_id      uuid not null references public.posts (id) on delete cascade,
  position     int not null check (position between 0 and 5),
  storage_path text not null unique,
  mime_type    text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes   int not null check (size_bytes between 1 and 3145728),
  width        int not null check (width between 1 and 4000),
  height       int not null check (height between 1 and 4000),
  alt_en       text not null default '' check (char_length(alt_en) <= 250),
  alt_bg       text not null default '' check (char_length(alt_bg) <= 250),
  created_at   timestamptz not null default internal.now(),
  constraint post_photos_position_key unique (post_id, position) deferrable initially deferred,
  constraint post_photos_path_shape check (
    storage_path ~ ('^' || post_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'))
);
comment on table public.post_photos is 'PII+MINORS: photos shown with a post in the member area only (never on the public site). Keys into the private post-photos bucket.';

create table public.post_attachments (
  id           uuid primary key default extensions.gen_random_uuid(),
  post_id      uuid not null references public.posts (id) on delete cascade,
  position     int not null check (position between 0 and 9),
  name         text not null check (char_length(name) between 1 and 200),
  file_type    text not null check (file_type in ('pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'svg', 'zip', 'mp4', 'txt')),
  size_bytes   bigint not null check (size_bytes between 1 and 524288000),
  storage_path text,
  created_at   timestamptz not null default internal.now(),
  constraint post_attachments_position_key unique (post_id, position) deferrable initially deferred
);
comment on table public.post_attachments is 'Attachment metadata only in M3 (storage_path is null until the post-attachments bucket arrives in M4).';

create table public.post_related (
  post_id         uuid not null references public.posts (id) on delete cascade,
  related_post_id uuid not null references public.posts (id) on delete cascade,
  position        int not null check (position between 0 and 9),
  primary key (post_id, related_post_id),
  check (post_id <> related_post_id),
  constraint post_related_position_key unique (post_id, position) deferrable initially deferred
);
comment on table public.post_related is 'Editorial links between announcements (ids the author could see when saving).';
create index post_related_related_idx on public.post_related (related_post_id);

create table public.post_reads (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.members (user_id) on delete cascade,
  read_at timestamptz not null default internal.now(),
  primary key (post_id, user_id)
);
comment on table public.post_reads is 'PII: who has read which announcement. Visible to the reader only; not audited.';
create index post_reads_user_idx on public.post_reads (user_id);

do $$
declare
  t text;
begin
  foreach t in array array['post_transitions', 'posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related', 'post_reads'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
