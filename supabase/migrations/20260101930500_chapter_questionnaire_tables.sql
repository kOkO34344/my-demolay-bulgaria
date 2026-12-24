-- Beta chapter questionnaire (band 93, owner decision 2026-12-24). During the beta every signed-in person who
-- belongs to a chapter (обител) may answer a short, optional questionnaire about what the app is missing for it:
-- chapter details, planned events, events that look wrong, and anything else. Several people of one chapter may
-- answer; the system administrator compares the answers and applies what is right through update_chapter.
--
--  * public.chapter_questionnaire_responses: one row per person per chapter, edited in place. A person reads only
--    their own row; holders of system.manage read all. No write grant: every write is a definer RPC (next migration).
--  * public.chapter_questionnaire_reviews: the administrator's "reviewed" mark per chapter. No grant, no policy: read
--    only through the review RPCs.
--  * The switch is the row internal.settings ('chapter_questionnaire', 'on'). Missing row or any other value is OFF.
--    Turning it on in production is one statement (docs/PRODUCTION-RUNBOOK.md) or the audited RPC
--    chapter_questionnaire_set_enabled:
--      insert into internal.settings (key, value) values ('chapter_questionnaire', 'on')
--      on conflict (key) do update set value = excluded.value;

create table public.chapter_questionnaire_responses (
  user_id         uuid not null references public.members (user_id) on delete cascade,
  chapter_id      uuid not null references public.chapters (id) on delete cascade,
  meeting_day     text check (meeting_day in ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')),
  meeting_time    text check (meeting_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  meeting_place   text check (char_length(meeting_place) between 1 and 200),
  meeting_address text check (char_length(meeting_address) between 1 and 300),
  description     text check (char_length(description) between 1 and 1000),
  founded_year    int check (founded_year between 1919 and 2100),
  contact_email   text check (char_length(contact_email) <= 254 and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$'),
  -- [{date, title, place}], at most 10; shape checked by the RPC
  planned_events  jsonb not null default '[]'::jsonb
    check (pg_catalog.jsonb_typeof(planned_events) = 'array' and pg_catalog.jsonb_array_length(planned_events) <= 10),
  wrong_event_ids uuid[] not null default '{}' check (cardinality(wrong_event_ids) <= 20),
  events_note     text check (char_length(events_note) between 1 and 1000),
  general_note    text check (char_length(general_note) between 1 and 2000),
  may_contact     boolean,
  created_at      timestamptz not null default internal.now(),
  updated_at      timestamptz not null default internal.now(),
  primary key (user_id, chapter_id)
);
create index chapter_questionnaire_responses_chapter_idx on public.chapter_questionnaire_responses (chapter_id, updated_at);
create trigger chapter_questionnaire_responses_touch before update on public.chapter_questionnaire_responses
  for each row execute function internal.touch_updated_at();
comment on table public.chapter_questionnaire_responses is 'PII: free-text answers about a chapter from its members. Own row, or system.manage; every write is a definer RPC.';

create table public.chapter_questionnaire_reviews (
  chapter_id  uuid primary key references public.chapters (id) on delete cascade,
  reviewed_at timestamptz not null default internal.now(),
  reviewed_by uuid references public.members (user_id) on delete set null
);
create index chapter_questionnaire_reviews_by_idx on public.chapter_questionnaire_reviews (reviewed_by);
comment on table public.chapter_questionnaire_reviews is 'The administrator''s reviewed mark per chapter. No grants; read through chapter_questionnaire_overview and chapter_questionnaire_review_get.';

alter table public.chapter_questionnaire_responses enable row level security;
alter table public.chapter_questionnaire_responses force row level security;
alter table public.chapter_questionnaire_reviews enable row level security;
alter table public.chapter_questionnaire_reviews force row level security;

grant select on public.chapter_questionnaire_responses to authenticated;

create policy chapter_questionnaire_responses_select_own on public.chapter_questionnaire_responses for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));
create policy chapter_questionnaire_responses_select_admin on public.chapter_questionnaire_responses for select to authenticated
  using ((select app.can_anywhere('system.manage')));

-- The switch: off until a row says 'on'.
insert into internal.settings (key, value) values ('chapter_questionnaire', 'off') on conflict (key) do nothing;

create function internal.chapter_questionnaire_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.value = 'on' from internal.settings s where s.key = 'chapter_questionnaire'), false)
$$;
revoke all on function internal.chapter_questionnaire_on() from public, anon, authenticated;

insert into app.audit_actions (code) values
  ('chapter_questionnaire.saved'), ('chapter_questionnaire.reviewed'), ('chapter_questionnaire.switched')
  on conflict do nothing;
