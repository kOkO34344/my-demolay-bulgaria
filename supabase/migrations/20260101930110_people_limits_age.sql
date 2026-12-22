-- The minimum age is 12 and the first age band is 12_17 (R1, R7, R10). The check in
-- 20260101500030_accounts_internal.sql already reads app.limit('MIN_AGE'), and the regenerated reference migration
-- (20260101000903) sets the limit to 12, so the acceptance of age 12 and the refusal of age 11 need no change here.
-- This file replaces the two functions that name the band, each copied from its latest definition and changed only
-- by the band key (14_17 becomes 12_17):
--   internal.age_band                  <- 20260101500030_accounts_internal.sql (read by onboarding_status)
--   internal.onboarding_insights_raw   <- 20260101500070_accounts_onboarding.sql
-- The under-14 rule needs no separate gate in signup_start: a claimant under PARENT_CONSENT_AGE may start, and
-- internal.person_claim_apply (20260101930080) records no consent rows for the child; the parent gives them
-- (parent_consent_give).

create or replace function internal.age_band(p_birth date) returns text
language sql stable set search_path = '' as $$
  select case
    when internal.age_on(p_birth, internal.today()) is null or internal.age_on(p_birth, internal.today()) < 0 then null
    when internal.age_on(p_birth, internal.today()) < 18 then '12_17'
    when internal.age_on(p_birth, internal.today()) < 21 then '18_20'
    when internal.age_on(p_birth, internal.today()) < 30 then '21_29'
    else '30_plus' end
$$;

create or replace function internal.onboarding_insights_raw(p_chapters uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'members', (select count(*) from public.members m
                 where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (p_chapters)),
    'respondents', (select count(*) from public.members m join public.onboarding_answers oa on oa.user_id = m.user_id
                     where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (p_chapters) and oa.completed_at is not null),
    'interests', (select pg_catalog.jsonb_object_agg(o, (select count(*) from public.members m join public.onboarding_answers oa on oa.user_id = m.user_id
                     where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (p_chapters)
                       and oa.completed_at is not null and o = any (oa.interests)))
                    from unnest(internal.onboarding_interests()) o),
    'availability', (select pg_catalog.jsonb_object_agg(o, (select count(*) from public.members m join public.onboarding_answers oa on oa.user_id = m.user_id
                     where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (p_chapters)
                       and oa.completed_at is not null and o = any (oa.availability)))
                    from unnest(internal.onboarding_availability()) o),
    'ageBands', (select pg_catalog.jsonb_object_agg(b, (select count(*) from public.members m join public.member_private mp on mp.user_id = m.user_id
                     where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (p_chapters)
                       and internal.age_band(mp.birth_date) = b))
                  from unnest(array['12_17', '18_20', '21_29', '30_plus']) b),
    'helpOffers', (select pg_catalog.jsonb_object_agg(o, (select count(*) from public.members m join public.onboarding_answers oa on oa.user_id = m.user_id
                     where m.status = 'active' and m.chapter_id = any (p_chapters)
                       and oa.completed_at is not null and o = any (oa.help_offers)))
                    from unnest(internal.onboarding_help_offers()) o))
$$;

revoke all on function internal.age_band(date), internal.onboarding_insights_raw(uuid[]) from public, anon, authenticated;
