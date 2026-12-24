-- M2g.1: usage analytics. Sign-in sessions, feature events, the daily roll-up and the geo attribution.
-- No third-party tracker: sessions are written by the `usage-session` edge function (service role) and
-- events by the app through public.record_usage_events (route id codes only). Raw rows and IP addresses
-- are kept 12 months (internal.usage_purge); the roll-up holds no user id and no IP and is kept indefinitely.
-- The full IP address is stored for every member, minors included, with no truncation (owner, 2026-12-22,
-- flagged for counsel as Q3); ip_truncated stays false and exists so that counsel can change that later.

-- The allowlist of feature codes an event may carry: the route ids of the app and named actions.
create table app.usage_features (
  key text primary key check (key ~ '^[a-zA-Z][a-zA-Z0-9]{1,39}$')
);
comment on table app.usage_features is 'Reference data: the feature codes a usage event may carry (route ids and named actions). A code outside the list is dropped, never stored.';
insert into app.usage_features (key) values
  ('home'), ('news'), ('newsDetail'), ('events'), ('eventCreate'), ('eventAdd'), ('eventsFill'), ('eventDetail'),
  ('eventEdit'), ('eventAttendance'), ('calendar'), ('chapter'), ('chapterQuestionnaire'), ('legalIndex'),
  ('legalDocument'), ('resources'), ('resourceDownload'), ('resourceSubmit'), ('notifications'), ('profile'),
  ('onboarding'), ('welcome'), ('more'), ('helpdesk'), ('helpdeskQueue'), ('abroad'), ('parents'), ('parentPost'),
  ('search'), ('officerWorkspace'), ('content'), ('contentCreate'), ('contentEdit'), ('members'), ('verification'),
  ('invitations'), ('admin'), ('adminMembers'), ('adminChapters'), ('adminContent'), ('adminEvents'), ('adminRoles'),
  ('adminPermissions'), ('adminMappings'), ('adminTranslations'), ('adminAudit'), ('adminSync'), ('adminPeople'),
  ('adminWaves'), ('adminChapterQuestionnaire'), ('adminUsage'), ('dues'), ('duesOld'), ('treasury'), ('duesReceipt')
on conflict do nothing;
alter table app.usage_features enable row level security;
alter table app.usage_features force row level security;

-- One row per sign-in (a new id on each sign-in, not on a token refresh). chapter_id, member_type and is_minor
-- are snapshots at sign-in, so a later chapter move does not rewrite history. Coordinates are the city's
-- centroid rounded to two decimals, never the visitor's position.
create table public.usage_sessions (
  id           uuid primary key default pg_catalog.gen_random_uuid(),
  user_id      uuid not null references public.members (user_id) on delete cascade,
  chapter_id   uuid references public.chapters (id) on delete set null,
  member_type  text check (member_type in ('active', 'senior', 'advisor', 'parent')),
  is_minor     boolean not null,
  started_at   timestamptz not null default internal.now(),
  last_seen_at timestamptz not null,
  ip           inet,
  ip_truncated boolean not null default false,
  country_code text check (country_code ~ '^[A-Z]{2}$'),
  region       text check (char_length(region) <= 80),
  city         text check (char_length(city) <= 80),
  lat          numeric(5,2) check (lat between -90 and 90),
  lon          numeric(5,2) check (lon between -180 and 180),
  ua_family    text check (char_length(ua_family) <= 40),
  device_class text check (device_class in ('phone', 'tablet', 'desktop', 'other'))
);
comment on table public.usage_sessions is 'PII+MINORS: one row per sign-in with the full IP address and the approximate city. Kept 12 months; read only through the usage RPCs.';
create index usage_sessions_user_idx on public.usage_sessions (user_id, started_at desc);
create index usage_sessions_started_idx on public.usage_sessions (started_at desc);
create index usage_sessions_chapter_idx on public.usage_sessions (chapter_id);

-- Feature events: a route id or a named action, never a URL, a query string or free text, and no IP.
create table public.usage_events (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references public.usage_sessions (id) on delete cascade,
  user_id     uuid not null references public.members (user_id) on delete cascade,
  chapter_id  uuid references public.chapters (id) on delete set null,
  is_minor    boolean not null,
  occurred_at timestamptz not null default internal.now(),
  kind        text not null check (kind in ('page', 'feature')),
  feature_key text not null references app.usage_features (key)
);
comment on table public.usage_events is 'PII+MINORS: feature use per session (route id codes only). Kept 12 months; read only through the usage RPCs.';
create index usage_events_session_idx on public.usage_events (session_id);
create index usage_events_user_idx on public.usage_events (user_id, occurred_at desc);
create index usage_events_occurred_idx on public.usage_events (occurred_at);
create index usage_events_chapter_idx on public.usage_events (chapter_id);
create index usage_events_feature_idx on public.usage_events (feature_key);

-- The daily roll-up, by Sofia day. No user id, no IP. Kept indefinitely. kind 'login' counts sign-ins
-- (feature_key 'login'); events = sign-ins or events, users = distinct people, sessions = distinct sessions.
create table public.usage_daily (
  id           bigint generated always as identity primary key,
  day          date not null,
  kind         text not null check (kind in ('login', 'page', 'feature')),
  feature_key  text not null check (char_length(feature_key) <= 40),
  chapter_id   uuid references public.chapters (id) on delete set null,
  country_code text,
  city         text,
  device_class text,
  is_minor     boolean not null,
  events       bigint not null check (events >= 0),
  users        bigint not null check (users >= 0),
  sessions     bigint not null check (sessions >= 0),
  constraint usage_daily_cell unique nulls not distinct (day, kind, feature_key, chapter_id, country_code, city, device_class, is_minor)
);
comment on table public.usage_daily is 'Usage totals per Sofia day, kind, feature, chapter, country, city, device class and minor flag. No user id and no IP. Kept indefinitely.';
create index usage_daily_chapter_idx on public.usage_daily (chapter_id);

-- Which geo database produced the cities (shown on the dashboard, as the CC BY licence of DB-IP needs).
create table public.usage_geo_attribution (
  id        smallint primary key check (id = 1),
  source    text not null check (char_length(source) between 1 and 200),
  version   text not null check (char_length(version) between 1 and 40),
  loaded_at timestamptz not null default internal.now()
);
comment on table public.usage_geo_attribution is 'The self-hosted geo database in use (source, version), written by scripts/build-geo-db.mjs through the service role.';

alter table public.usage_sessions enable row level security;
alter table public.usage_sessions force row level security;
alter table public.usage_events enable row level security;
alter table public.usage_events force row level security;
alter table public.usage_daily enable row level security;
alter table public.usage_daily force row level security;
alter table public.usage_geo_attribution enable row level security;
alter table public.usage_geo_attribution force row level security;
