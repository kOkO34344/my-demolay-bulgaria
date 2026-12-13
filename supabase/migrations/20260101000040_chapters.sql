-- Chapters (Обители). Names are readable by every authenticated member; meeting details need
-- chapter.read in scope. Chapters are never hard-deleted. Writes only through create_chapter /
-- update_chapter (…000120) which audit; the deferred guard is registered in …000080.

create table public.chapters (
  id             uuid primary key default extensions.gen_random_uuid(),
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  name_en        text not null check (char_length(name_en) between 1 and 120),
  name_bg        text not null check (char_length(name_bg) between 1 and 120),
  city_en        text not null check (char_length(city_en) between 1 and 80),
  city_bg        text not null check (char_length(city_bg) between 1 and 80),
  description_en text not null default '' check (char_length(description_en) <= 2000),
  description_bg text not null default '' check (char_length(description_bg) <= 2000),
  founded_at     date,
  status         text not null default 'active' check (status in ('active', 'inactive')),
  is_fictional   boolean not null default false,
  image_path     text,
  created_at     timestamptz not null default internal.now(),
  updated_at     timestamptz not null default internal.now()
);
comment on table public.chapters is 'Chapters (Obiteli). Public columns only; meeting details live in chapter_details.';

create table public.chapter_details (
  chapter_id          uuid primary key references public.chapters (id) on delete restrict,
  meeting_schedule_en text not null default '',
  meeting_schedule_bg text not null default '',
  meeting_venue_en    text not null default '',
  meeting_venue_bg    text not null default '',
  meeting_address_en  text not null default '',
  meeting_address_bg  text not null default '',
  meeting_notes_en    text,
  meeting_notes_bg    text,
  created_at          timestamptz not null default internal.now(),
  updated_at          timestamptz not null default internal.now()
);
comment on table public.chapter_details is 'Meeting details of a chapter (members of the chapter and national roles only).';

create trigger chapters_touch before update on public.chapters
  for each row execute function internal.touch_updated_at();
create trigger chapter_details_touch before update on public.chapter_details
  for each row execute function internal.touch_updated_at();
create trigger chapters_no_delete before delete on public.chapters
  for each row execute function internal.deny_mutation();
create trigger chapter_details_no_delete before delete on public.chapter_details
  for each row execute function internal.deny_mutation();

alter table public.chapters enable row level security;
alter table public.chapters force row level security;
alter table public.chapter_details enable row level security;
alter table public.chapter_details force row level security;
