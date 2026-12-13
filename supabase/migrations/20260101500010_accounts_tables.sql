-- Accounts (M3.5, band 50): tables of signup, invitations, onboarding, consent documents and the
-- rate limiter. Every table has forced RLS and no write grant to anon or authenticated: all writes
-- go through the definer RPCs of the following migrations (each of which audits).
--
-- Cross-table notes:
--  * invitations.accepted_user_id carries no FK to members on purpose: a rejected applicant is erased
--    by internal.erase_pending_member, and a cascading update of an audited table would need its own
--    audit row.
--  * signup_requests is registered with internal.register_require_audit in …500090.

-- Reference data: the versions of the documents a signup accepts (inserted here: reference data).
create table public.consent_documents (
  kind         text not null check (kind in ('privacy', 'terms', 'photo')),
  version      text not null check (char_length(version) between 1 and 40),
  published_at timestamptz not null default internal.now(),
  is_current   boolean not null default false,
  created_at   timestamptz not null default internal.now(),
  primary key (kind, version)
);
create unique index consent_documents_current_key on public.consent_documents (kind) where is_current;
comment on table public.consent_documents is 'Reference data: versions of the signed documents (no personal data). Readable by anyone.';
insert into public.consent_documents (kind, version, is_current, published_at) values
  ('privacy', '2026-09', true, '2026-09-01T00:00:00Z'),
  ('terms', '2026-09', true, '2026-09-01T00:00:00Z'),
  ('photo', '2026-09', true, '2026-09-01T00:00:00Z');

-- Invitations (before drafts: drafts reference them) -----------------------------------------------
create table public.invitations (
  id                uuid primary key default extensions.gen_random_uuid(),
  token_hash        bytea not null unique check (octet_length(token_hash) = 32),
  email             extensions.citext not null,
  first_name        text not null check (char_length(first_name) between 1 and 60),
  last_name         text not null check (char_length(last_name) between 1 and 60),
  member_type       text not null check (member_type in ('active', 'senior', 'advisor', 'parent')),
  chapter_id        uuid not null references public.chapters (id) on delete restrict,
  dem_id            text,
  child_dem_id      text,
  invited_by        uuid not null references public.members (user_id) on delete restrict,
  inviter_name      jsonb not null,
  pre_approved      boolean not null default false,
  create_request_id uuid,
  status            text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  created_at        timestamptz not null default internal.now(),
  updated_at        timestamptz not null default internal.now(),
  expires_at        timestamptz not null,
  accepted_at       timestamptz,
  accepted_user_id  uuid,
  revoked_at        timestamptz,
  check (member_type <> 'parent' or dem_id is null),
  check (member_type = 'parent' or child_dem_id is null),
  check (not pre_approved
         or (member_type = 'parent' and child_dem_id is not null)
         or (member_type <> 'parent' and dem_id is not null))
);
-- Expiry is computed in invitation_list; the status column only stores pending|accepted|revoked.
create unique index invitations_pending_email_key on public.invitations (email) where status = 'pending';
create unique index invitations_pending_dem_id_key on public.invitations (upper(dem_id)) where status = 'pending' and dem_id is not null;
create unique index invitations_create_request_key on public.invitations (invited_by, create_request_id) where create_request_id is not null;
create index invitations_chapter_idx on public.invitations (chapter_id, status);
create index invitations_invited_by_idx on public.invitations (invited_by);
create trigger invitations_touch before update on public.invitations
  for each row execute function internal.touch_updated_at();
comment on table public.invitations is 'PII+MINORS: invitations by officers. The token is stored as a sha256 hash only (token_hash is never granted). The status stays pending after expiry; invitation_list derives expired.';

-- Signup drafts: service only, deleted at finalize; holds only code hashes and a bcrypt hash ---------
create table public.signup_drafts (
  id              uuid primary key default extensions.gen_random_uuid(),
  member_type     text not null check (member_type in ('active', 'senior', 'advisor', 'parent')),
  first_name      text not null check (char_length(first_name) between 1 and 60),
  last_name       text not null check (char_length(last_name) between 1 and 60),
  birth_date      date not null,
  chapter_id      uuid not null references public.chapters (id) on delete restrict,
  dem_id          text,
  child_dem_id    text,
  email           extensions.citext not null,
  phone           text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  password_hash   text not null check (password_hash ~ '^\$2[abxy]?\$'),
  invitation_id   uuid references public.invitations (id) on delete restrict,
  consents        jsonb not null check (consents ? 'privacy' and consents ? 'terms'),
  email_code_hash bytea not null,
  phone_code_hash bytea not null,
  expires_at      timestamptz not null,
  failed_attempts int not null default 0 check (failed_attempts between 0 and 5),
  resend_count    int not null default 0 check (resend_count between 0 and 3),
  last_sent_at    timestamptz not null,
  verified_at     timestamptz,
  created_at      timestamptz not null default internal.now(),
  updated_at      timestamptz not null default internal.now(),
  check ((member_type = 'parent' and child_dem_id is not null and dem_id is null)
      or (member_type <> 'parent' and dem_id is not null and child_dem_id is null))
);
create index signup_drafts_chapter_idx on public.signup_drafts (chapter_id);
create index signup_drafts_invitation_idx on public.signup_drafts (invitation_id);
create index signup_drafts_expires_idx on public.signup_drafts (expires_at);
create trigger signup_drafts_touch before update on public.signup_drafts
  for each row execute function internal.touch_updated_at();
comment on table public.signup_drafts is 'PII+MINORS: signup in progress. Service role only; stores bcrypt and code hashes, never a password or a code; deleted at finalize.';

-- Requests waiting for a verifier: read only through verification_list(). The cascade lets the foundation's
-- erase_pending_member remove a pending member whose request is still open (a reject deletes it explicitly first).
create table public.signup_requests (
  user_id           uuid primary key references public.members (user_id) on delete cascade,
  chapter_id        uuid not null references public.chapters (id) on delete restrict,
  submitted_at      timestamptz not null default internal.now(),
  email_verified_at timestamptz not null,
  phone_verified_at timestamptz not null,
  claimed_dem_id    text,
  child_dem_id      text,
  invitation_id     uuid references public.invitations (id) on delete restrict,
  invited_by        uuid references public.members (user_id) on delete restrict,
  created_at        timestamptz not null default internal.now()
);
create index signup_requests_chapter_idx on public.signup_requests (chapter_id, submitted_at);
create index signup_requests_invitation_idx on public.signup_requests (invitation_id);
create index signup_requests_invited_by_idx on public.signup_requests (invited_by);
comment on table public.signup_requests is 'PII+MINORS: a pending member''s signup claims. No grants; read only through verification_list() (audited).';

-- Onboarding answers: one row per member, readable by its owner only ------------------------------
create table public.onboarding_answers (
  user_id      uuid primary key references public.members (user_id) on delete cascade,
  member_type  text not null check (member_type in ('active', 'senior', 'advisor', 'parent')),
  interests    text[] not null default '{}'
    check (interests <@ array['leadership', 'public_speaking', 'service', 'education', 'ritual', 'sports', 'outdoors', 'social', 'arts', 'technology']
           and cardinality(interests) <= 10),
  availability text[] not null default '{}'
    check (availability <@ array['weekday_evenings', 'saturdays', 'sundays', 'school_holidays'] and cardinality(availability) <= 4),
  help_offers  text[] not null default '{}'
    check (help_offers <@ array['event_help', 'photography', 'mentoring', 'teaching', 'driving', 'fundraising'] and cardinality(help_offers) <= 6),
  completed_at timestamptz,
  skipped_at   timestamptz,
  created_at   timestamptz not null default internal.now(),
  updated_at   timestamptz not null default internal.now(),
  check (member_type <> 'parent' or cardinality(interests) = 0)
);
create trigger onboarding_answers_touch before update on public.onboarding_answers
  for each row execute function internal.touch_updated_at();
comment on table public.onboarding_answers is 'PII+MINORS: self-reported interests, availability and help offers. Own row only; staff see only suppressed totals through onboarding_insights.';

-- Rate limiter: keys are sha256 hex digests of email, phone, ip or user id -------------------------
create table public.rate_limits (
  key          text not null check (key ~ '^[0-9a-f]{64}$'),
  window_start timestamptz not null,
  hits         int not null default 0,
  primary key (key, window_start)
);
create index rate_limits_window_idx on public.rate_limits (window_start);
comment on table public.rate_limits is 'PII: hashed rate-limit counters (sha256 of email, phone or ip). No grants.';

-- Privileges and RLS ------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['consent_documents', 'invitations', 'signup_drafts', 'signup_requests', 'onboarding_answers', 'rate_limits'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

grant select on public.consent_documents to anon, authenticated;
-- token_hash and create_request_id are never granted.
grant select (id, email, first_name, last_name, member_type, chapter_id, dem_id, child_dem_id, invited_by, inviter_name,
              pre_approved, status, created_at, expires_at, accepted_at, accepted_user_id, revoked_at)
  on public.invitations to authenticated;
grant select on public.onboarding_answers to authenticated;
-- The M4 edge function reads the bcrypt hash to create the GoTrue user; every write goes through RPCs.
grant select on public.signup_drafts to service_role;
