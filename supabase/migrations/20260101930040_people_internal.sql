-- Internal helpers of the people registry (M2d.1): the Europe/Sofia date, the claim state of a person, the
-- effective member type and status, the age band, display names and the constants of this band. None of these has
-- a grant: only the definer RPCs of this band call them.

-- Constants of this band. The spec names CLAIM_TTL_DAYS and WAVE_BATCH_MAX as limits of DB_LIMITS (M2d.0 (c)); they
-- are not in app.limits yet (app.limits is generated from DB_LIMITS and no item inserts into it), so they live here
-- until M2d.0 adds them. Replace the body, not the callers, when they move.
create function internal.people_const(p_key text) returns int
language sql immutable set search_path = '' as $$
  select case p_key
    when 'CLAIM_TTL_DAYS' then 30
    when 'WAVE_BATCH_MAX' then 100
    when 'WAVE_PERSON_IDS_MAX' then 5
    when 'REMINDER_MAX' then 3
    when 'REMINDER_GAP_DAYS' then 7
    when 'SET_WAVE_MAX' then 200
    when 'IMPORT_MAX' then 100
    else null end
$$;

-- The calendar date in Bulgaria: ages and the senior job run on it (never the UTC date).
create function internal.sofia_date(p_at timestamptz default internal.now()) returns date
language sql stable set search_path = '' as $$
  select (p_at at time zone 'Europe/Sofia')::date
$$;

-- The age band of an age (the first band is 12_17: R7, R10). Null for an unknown or impossible age.
create function internal.age_band_of(p_age int) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_age is null or p_age < 0 then null
    when p_age < 18 then '12_17'
    when p_age < 21 then '18_20'
    when p_age < 30 then '21_29'
    else '30_plus' end
$$;

-- The birth date that counts: the member's own private row for a claimed person, the record's otherwise.
create function internal.person_birth_date(p public.person_records) returns date
language sql stable security definer set search_path = '' as $$
  select coalesce((select mp.birth_date from public.member_private mp where mp.user_id = p.claimed_user_id), p.birth_date)
$$;

-- Age on the Sofia date; with no birth date but a majority date (the 18th birthday) the age is derived from it.
create function internal.person_age(p public.person_records, p_on date default internal.sofia_date()) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(internal.age_on(internal.person_birth_date(p), p_on),
                  case when p.majority_on is null then null else internal.age_on(p.majority_on, p_on) + app.limit('ADULT_AGE') end)
$$;

-- unclaimed, invited, claimed, minor_waiting or lost (a claim that was rejected or erased: claimable again).
create function internal.person_claim_state(p public.person_records) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  m public.members%rowtype;
begin
  if p.claimed_user_id is not null then
    select * into m from public.members x where x.user_id = p.claimed_user_id;
    if not found then
      return 'lost';
    end if;
    if m.status = 'pending'
       and internal.age_on((select mp.birth_date from public.member_private mp where mp.user_id = m.user_id), internal.sofia_date())
           < app.limit('ADULT_AGE') then
      return 'minor_waiting';
    end if;
    return 'claimed';
  end if;
  if exists (select 1 from public.invitations i
              where i.person_id = p.id and i.kind = 'claim' and i.status = 'pending' and i.expires_at > internal.now()) then
    return 'invited';
  end if;
  return 'unclaimed';
end $$;

-- An active record aged SENIOR_AGE or more is a senior by rule (decision 8). Never for an advisor.
create function internal.person_effective_member_type(p public.person_records) returns text
language sql stable security definer set search_path = '' as $$
  select case when p.member_type = 'active'
                and internal.person_age(p) >= app.limit('SENIOR_AGE')
              then 'senior' else p.member_type end
$$;

-- A claimed person has the status of the account; an unclaimed one is active while the record is active, senior or
-- advisor as imported (M2e and M2f read status through this function).
create function internal.person_effective_status(p public.person_records) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p.claimed_user_id is not null and exists (select 1 from public.members m where m.user_id = p.claimed_user_id)
      then (select m.status from public.members m where m.user_id = p.claimed_user_id)
    when p.member_type in ('active', 'senior', 'advisor') then 'active'
    else null end
$$;

create function internal.person_display(p public.person_records) returns jsonb
language sql immutable set search_path = '' as $$
  select internal.loc(p.first_name_en || ' ' || p.last_name_en,
                      coalesce(p.first_name_bg, p.first_name_en) || ' ' || coalesce(p.last_name_bg, p.last_name_en))
$$;

-- Is the caller an active holder of system.manage? For the service functions (they take the actor as an argument).
create function internal.people_actor_ok(p_actor uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_actor is not null
     and exists (select 1 from public.members m where m.user_id = p_actor and m.status = 'active')
     and internal.can_for(p_actor, p_permission, '{}', internal.now())
$$;

-- The next wizard step after one that was finished (chapter is reserved for M2e.5 and is skipped here).
create function internal.claim_next_step(p_step text) returns text
language sql immutable set search_path = '' as $$
  select case p_step
    when 'confirm' then 'photo'
    when 'photo' then 'enrichment'
    when 'enrichment' then 'questionnaire'
    when 'chapter' then 'questionnaire'
    when 'questionnaire' then 'done'
    else p_step end
$$;

revoke all on function internal.people_const(text), internal.sofia_date(timestamptz), internal.age_band_of(int),
  internal.person_birth_date(public.person_records), internal.person_age(public.person_records, date),
  internal.person_claim_state(public.person_records), internal.person_effective_member_type(public.person_records),
  internal.person_effective_status(public.person_records), internal.person_display(public.person_records),
  internal.people_actor_ok(uuid, text), internal.claim_next_step(text)
  from public, anon, authenticated;
