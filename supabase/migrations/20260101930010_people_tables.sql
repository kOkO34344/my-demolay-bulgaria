-- People registry (M2d.1, band 93): the registry of people is separate from accounts. Tables: chapters.kind
-- with the three hidden national placeholder chapters, person_records (core record, contacts included),
-- person_restricted (special-category, family and ledger data: no grant at all), member_enrichment (the four
-- enrichment questions), rollout_waves, and the column additions of invitations, signup_drafts and
-- member_consents. Every table has forced RLS and no grant to anon or authenticated: every read and write goes
-- through the definer RPCs of the following migrations (each of which audits).
--
-- Cross-table notes:
--  * person_records.claimed_user_id carries no FK to members on purpose (as invitations.accepted_user_id): a
--    rejected applicant is erased by internal.erase_pending_member and the person record stays, claimable again.
--  * invitations.person_id restricts: a person with an invitation row is never deleted.

-- Chapters: a kind, and the hidden national placeholders (decision 4) ---------------------------------------------
alter table public.chapters
  add column kind text not null default 'chapter' check (kind in ('chapter', 'at_large', 'national_staff'));
comment on column public.chapters.kind is 'chapter (a real chapter), at_large (hidden national placeholder) or national_staff (hidden placeholder). Every listing and count filters kind = chapter.';

-- The placeholders hold national people only: no chapter-scoped role is ever assigned to them. They are reference
-- rows written once by this migration, not an administrative action, so the commit-time guards of chapters and
-- registry_chapter_codes are lifted for these inserts and restored at the end of the file.
alter table public.chapters disable trigger require_audit;
alter table public.registry_chapter_codes disable trigger require_audit;
with ins as (
  insert into public.chapters (slug, name_en, name_bg, city_en, city_bg, status, kind, is_fictional) values
    ('bulgaria-chapter-at-large', 'Bulgaria - Chapter at Large', 'България - Chapter at Large (национални членове)',
     'Bulgaria', 'България', 'active', 'at_large', false),
    ('bulgaria-priory-at-large', 'Bulgaria - Priory at Large', 'България - Priory at Large (национални членове)',
     'Bulgaria', 'България', 'active', 'at_large', false),
    ('bulgaria-jurisdiction', 'Bulgaria (Jurisdiction)', 'България (юрисдикция)',
     'Bulgaria', 'България', 'active', 'national_staff', false)
  returning id, slug, kind
), codes as (
  insert into public.registry_chapter_codes (code, chapter_id)
  select case i.slug when 'bulgaria-chapter-at-large' then '066999' when 'bulgaria-priory-at-large' then '066998' else '066000' end, i.id
    from ins i
  returning code
)
select count(*) from codes;

-- The five real chapters keep their rows; their registry codes are inserted only when the chapters exist (a fresh
-- database has none: the sysadmin maps them through the chapter-code screen or the import script's --init-codes).
insert into public.registry_chapter_codes (code, chapter_id)
select m.code, c.id
  from (values ('sveta-sofia', '066033'), ('tsarevgrad-tarnov', '066038'), ('sv-anastasia', '066036'),
               ('kapitan-petko-voyvoda', '066037'), ('sv-arhangel-mihail', '066039')) as m (slug, code)
  join public.chapters c on c.slug = m.slug
on conflict (code) do nothing;
alter table public.registry_chapter_codes enable trigger require_audit;
alter table public.chapters enable trigger require_audit;

-- Person records ----------------------------------------------------------------------------------------------------
create table public.person_records (
  id                         uuid primary key default extensions.gen_random_uuid(),
  dem_id                     text check (dem_id is null or dem_id ~ '^[0-9A-Za-z-]{3,20}$'),
  import_key                 text not null unique check (char_length(import_key) between 1 and 80),
  first_name_en              text not null check (char_length(first_name_en) between 1 and 80),
  last_name_en               text not null check (char_length(last_name_en) between 1 and 80),
  middle_name_en             text check (middle_name_en is null or char_length(middle_name_en) <= 80),
  first_name_bg              text check (first_name_bg is null or char_length(first_name_bg) between 1 and 80),
  last_name_bg               text check (last_name_bg is null or char_length(last_name_bg) between 1 and 80),
  middle_name_bg             text check (middle_name_bg is null or char_length(middle_name_bg) <= 80),
  member_type                text not null check (member_type in ('active', 'senior', 'advisor')),
  di_status                  text check (di_status is null or char_length(di_status) <= 80),
  advisor_status             text check (advisor_status is null or char_length(advisor_status) <= 80),
  chapter_id                 uuid not null references public.chapters (id) on delete restrict,
  chapter_code               text check (chapter_code is null or char_length(chapter_code) <= 32),
  majority_on                date,
  birth_date                 date,
  birth_date_self_declared   boolean not null default false,
  email                      extensions.citext check (email is null or char_length(email::text) <= 254),
  phone                      text check (phone is null or char_length(phone) <= 40),
  address_line               text check (address_line is null or char_length(address_line) <= 300),
  city                       text check (city is null or char_length(city) <= 120),
  postal_code                text check (postal_code is null or char_length(postal_code) <= 20),
  country                    text check (country is null or char_length(country) <= 80),
  positions                  jsonb not null default '[]'
    check (pg_catalog.jsonb_typeof(positions) = 'array' and pg_catalog.jsonb_array_length(positions) <= 20),
  rollout_wave               smallint check (rollout_wave between 1 and 3),
  wave_assigned_by           uuid,
  claimed_user_id            uuid,
  claimed_at                 timestamptz,
  claim_sent_at              timestamptz,
  claim_send_count           smallint not null default 0 check (claim_send_count >= 0),
  corrections                text check (corrections is null or char_length(corrections) <= 500),
  claim_step                 text not null default 'confirm' check (claim_step in ('confirm', 'photo', 'enrichment', 'chapter', 'questionnaire', 'done')),
  claim_confirmed_at         timestamptz,
  parent_email               extensions.citext check (parent_email is null or char_length(parent_email::text) <= 254),
  minor_review_note          text check (minor_review_note is null or char_length(minor_review_note) <= 80),
  source                     text not null check (source in ('di_csv', 'ledger', 'manual')),
  source_hash                text check (source_hash is null or source_hash ~ '^[0-9a-f]{64}$'),
  ledger_matched             boolean not null default false,
  is_fictional               boolean not null default false,
  created_at                 timestamptz not null default internal.now(),
  updated_at                 timestamptz not null default internal.now(),
  check (coalesce(char_length(address_line), 0) + coalesce(char_length(city), 0) + coalesce(char_length(postal_code), 0)
         + coalesce(char_length(country), 0) <= 300)
);
create unique index person_records_dem_id_key on public.person_records (upper(dem_id)) where dem_id is not null;
create index person_records_chapter_idx on public.person_records (chapter_id);
create index person_records_wave_idx on public.person_records (rollout_wave);
create index person_records_claimed_idx on public.person_records (claimed_user_id);
create index person_records_name_idx on public.person_records (last_name_en, first_name_en);
create trigger person_records_touch before update on public.person_records
  for each row execute function internal.touch_updated_at();
comment on table public.person_records is 'PII+MINORS: the registry of people (names, contacts, address, birth date) separate from accounts. No grant: read only through the definer RPCs of band 93, which audit.';
comment on column public.person_records.dem_id is 'Issued only by DeMolay International; null for a member who is not in eScribe yet. Never derived or generated.';
comment on column public.person_records.claimed_user_id is 'No FK to members on purpose: a rejected claim is erased and the record becomes claimable again (state lost).';

-- Special-category, family and ledger data: no grant at all -------------------------------------------------------
create table public.person_restricted (
  person_id                 uuid primary key references public.person_records (id) on delete cascade,
  belief_answer             text check (belief_answer is null or char_length(belief_answer) <= 500),
  is_mason                  boolean,
  sponsor_names             text[] check (sponsor_names is null or cardinality(sponsor_names) <= 20),
  sponsor_lodge             text check (sponsor_lodge is null or char_length(sponsor_lodge) <= 200),
  sponsor_lodge_town        text check (sponsor_lodge_town is null or char_length(sponsor_lodge_town) <= 120),
  parent1_name              text check (parent1_name is null or char_length(parent1_name) <= 200),
  parent1_status            text check (parent1_status in ('mason', 'senior_demolay', 'both', 'neither', 'unknown')),
  parent2_name              text check (parent2_name is null or char_length(parent2_name) <= 200),
  parent2_status            text check (parent2_status in ('mason', 'senior_demolay', 'both', 'neither', 'unknown')),
  employer_name             text check (employer_name is null or char_length(employer_name) <= 200),
  job_title                 text check (job_title is null or char_length(job_title) <= 200),
  employer_city             text check (employer_city is null or char_length(employer_city) <= 120),
  spouse_name               text check (spouse_name is null or char_length(spouse_name) <= 200),
  spouse_job                text check (spouse_job is null or char_length(spouse_job) <= 200),
  children                  jsonb not null default '[]',
  degree_dates              jsonb not null default '[]',
  awards                    jsonb not null default '[]',
  advisory_council_history  jsonb not null default '[]',
  di_history                jsonb not null default '[]',
  lcc_courses               jsonb not null default '[]',
  di_sessions               jsonb not null default '[]',
  social_networks           jsonb not null default '[]',
  ledger_import             jsonb not null default '{}',
  extra_columns             jsonb not null default '{}',
  is_fictional              boolean not null default false,
  created_at                timestamptz not null default internal.now(),
  updated_at                timestamptz not null default internal.now(),
  check (pg_catalog.jsonb_typeof(children) = 'array' and pg_catalog.jsonb_array_length(children) <= 100),
  check (pg_catalog.jsonb_typeof(degree_dates) = 'array' and pg_catalog.jsonb_array_length(degree_dates) <= 100),
  check (pg_catalog.jsonb_typeof(awards) = 'array' and pg_catalog.jsonb_array_length(awards) <= 100),
  check (pg_catalog.jsonb_typeof(advisory_council_history) = 'array' and pg_catalog.jsonb_array_length(advisory_council_history) <= 100),
  check (pg_catalog.jsonb_typeof(di_history) = 'array' and pg_catalog.jsonb_array_length(di_history) <= 100),
  check (pg_catalog.jsonb_typeof(lcc_courses) = 'array' and pg_catalog.jsonb_array_length(lcc_courses) <= 100),
  check (pg_catalog.jsonb_typeof(di_sessions) = 'array' and pg_catalog.jsonb_array_length(di_sessions) <= 100),
  check (pg_catalog.jsonb_typeof(social_networks) = 'array' and pg_catalog.jsonb_array_length(social_networks) <= 100),
  check (pg_catalog.jsonb_typeof(ledger_import) = 'object'),
  check (pg_catalog.jsonb_typeof(extra_columns) = 'object')
);
create trigger person_restricted_touch before update on public.person_restricted
  for each row execute function internal.touch_updated_at();
comment on table public.person_restricted is 'PII+MINORS: special-category, family and ledger data (belief answer, Masonic flags, sponsors, parents, spouse, children, employer, history, ledger row, every unmapped CSV column). No grant at all: read only through person_restricted_get (audited).';

-- Enrichment answers (self-service data, like onboarding_answers) ---------------------------------------------------
create table public.member_enrichment (
  user_id             uuid primary key references public.members (user_id) on delete cascade,
  interests_text      text check (interests_text is null or char_length(interests_text) between 50 and 500),
  study_work_field    text check (study_work_field is null or char_length(study_work_field) between 50 and 500),
  skills_to_develop   text check (skills_to_develop is null or char_length(skills_to_develop) between 50 and 500),
  preferred_event_type text check (preferred_event_type is null or char_length(preferred_event_type) between 50 and 500),
  social_media        jsonb not null default '[]'
    check (pg_catalog.jsonb_typeof(social_media) = 'array' and pg_catalog.jsonb_array_length(social_media) <= 6),
  completed_at        timestamptz,
  skipped_at          timestamptz,
  is_fictional        boolean not null default false,
  created_at          timestamptz not null default internal.now(),
  updated_at          timestamptz not null default internal.now()
);
create trigger member_enrichment_touch before update on public.member_enrichment
  for each row execute function internal.touch_updated_at();
comment on table public.member_enrichment is 'PII+MINORS: the four enrichment answers and optional social media of a member. Read by its owner through enrichment_mine and by person.restricted.read holders through enrichment_list (audited).';

-- Rollout waves ---------------------------------------------------------------------------------------------------
create table public.rollout_waves (
  wave       smallint primary key check (wave between 1 and 3),
  label_en   text not null,
  label_bg   text not null,
  opens_on   date,
  status     text not null default 'planned' check (status in ('planned', 'open', 'closed')),
  opened_at  timestamptz,
  opened_by  uuid,
  is_fictional boolean not null default false,
  created_at timestamptz not null default internal.now(),
  updated_at timestamptz not null default internal.now()
);
create trigger rollout_waves_touch before update on public.rollout_waves
  for each row execute function internal.touch_updated_at();
comment on table public.rollout_waves is 'Reference data of the three rollout waves and their state (no personal data). Read through waves_list.';
insert into public.rollout_waves (wave, label_en, label_bg) values
  (1, 'Advisors and administrators', 'Съветници и администратори'),
  (2, 'Master Councilors', 'Главни съветници'),
  (3, 'Active members and seniors', 'Активни членове и сеньори');

-- Column additions of the accounts tables --------------------------------------------------------------------------
alter table public.invitations
  add column kind text not null default 'staff' check (kind in ('staff', 'claim', 'minor_claim')),
  add column person_id uuid references public.person_records (id) on delete restrict,
  add column child_user_id uuid;
alter table public.invitations alter column first_name drop not null;
alter table public.invitations alter column last_name drop not null;
alter table public.invitations
  add constraint invitations_names_required check (kind <> 'staff' and kind <> 'claim' or (first_name is not null and last_name is not null)),
  add constraint invitations_claim_person check (kind <> 'claim' or person_id is not null);
create unique index invitations_pending_claim_key on public.invitations (person_id) where status = 'pending' and kind = 'claim';
create index invitations_person_idx on public.invitations (person_id);
create index invitations_child_user_idx on public.invitations (child_user_id);

alter table public.signup_drafts
  add column parent_email extensions.citext check (parent_email is null or char_length(parent_email::text) <= 254);
alter table public.member_consents
  add column batch_id uuid,
  add column given_by_user_id uuid;
create index member_consents_batch_idx on public.member_consents (batch_id);

-- The e-mail queue also serves people who have no account yet (the parent invited by a minor's claim): user_id
-- becomes optional and to_email carries the address. A row has one or the other. The sender (M4b send-outbox)
-- reads to_email when user_id is null and must clear params after sending (they hold the one-time link).
alter table public.email_outbox alter column user_id drop not null;
alter table public.email_outbox add column to_email extensions.citext check (to_email is null or char_length(to_email::text) <= 254);
alter table public.email_outbox add constraint email_outbox_recipient check (user_id is not null or to_email is not null);

-- Privileges and RLS -------------------------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['person_records', 'person_restricted', 'member_enrichment', 'rollout_waves'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
