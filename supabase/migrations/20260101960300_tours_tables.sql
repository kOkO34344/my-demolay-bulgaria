-- M2g.10: role tips after the first sign-in. The only server-side state is which tours a person has
-- seen, so a tour shows once. Self-service interface state, like the onboarding answers: own rows only,
-- no audit row, no notification. The rows go with the account (cascade).
create table public.tours_seen (
  user_id  uuid not null references public.members (user_id) on delete cascade,
  tour_key text not null check (tour_key ~ '^[a-z_]{2,40}$'),
  seen_at  timestamptz not null default internal.now(),
  primary key (user_id, tour_key)
);
comment on table public.tours_seen is 'Interface state: which role tours a person has seen. Own rows only, through tours_seen_mine, tours_mark_seen and tours_reset_mine. No grants.';

alter table public.tours_seen enable row level security;
alter table public.tours_seen force row level security;
