-- Accounts internals: constant-time hash compare, rate limiter, input helpers, the age rules,
-- internal.activate_pending (the ONLY path from pending to active; set_member_status refuses it) and
-- internal.suppress_insights (the k rule of the onboarding insights). None of these has a grant:
-- only the definer RPCs of this band call them.

-- Compares two byte strings without an early exit on the first differing byte.
create function internal.hash_equals(p_a bytea, p_b bytea) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_diff int := 0;
  v_len int;
  i int;
begin
  if p_a is null or p_b is null then
    return false;
  end if;
  v_len := greatest(pg_catalog.octet_length(p_a), pg_catalog.octet_length(p_b));
  v_diff := pg_catalog.octet_length(p_a) # pg_catalog.octet_length(p_b);
  for i in 0 .. v_len - 1 loop
    v_diff := v_diff | ((case when i < pg_catalog.octet_length(p_a) then pg_catalog.get_byte(p_a, i) else 0 end)
                      # (case when i < pg_catalog.octet_length(p_b) then pg_catalog.get_byte(p_b, i) else 0 end));
  end loop;
  return v_diff = 0;
end $$;

-- Counts a hit for (kind, value) in the current hour; PT409 hint rate_limited above p_max.
-- Keys are sha256 digests, so the table never holds an email, phone number or address.
create function internal.rate_limit_hit(p_kind text, p_value text, p_max int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_key text := pg_catalog.encode(sha256(pg_catalog.convert_to(p_kind || ':' || pg_catalog.lower(coalesce(p_value, '')), 'utf8')), 'hex');
  v_window timestamptz := pg_catalog.date_trunc('hour', internal.now());
  v_hits int;
begin
  insert into public.rate_limits as r (key, window_start, hits) values (v_key, v_window, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;
  if v_hits > p_max then
    raise exception using errcode = 'PT409', message = 'accounts.errors.rateLimited', hint = 'rate_limited';
  end if;
end $$;

-- DeMolay International member id as typed: letters, digits and hyphens (stored upper-case).
create function internal.valid_dem_id(p_value text) returns boolean
language sql immutable set search_path = '' as $$
  select p_value ~ '^[A-Z0-9][A-Z0-9-]{2,29}$'
$$;

create function internal.today() returns date
language sql stable set search_path = '' as $$
  select (internal.now() at time zone 'UTC')::date
$$;

-- Mirrors signupAgeProblem (domain/rules/members.ts): null when the birth date fits the member type,
-- else {key, blocking}. Blocking: no date, implausible, under MIN_AGE, advisor or parent under 18.
-- Non-blocking flags (active at 21 or older, senior under 21) are shown to the verifier only.
create function internal.accounts_age_problem(p_type text, p_birth date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_age int := internal.age_on(p_birth, internal.today());
begin
  if v_age is null then
    return pg_catalog.jsonb_build_object('key', 'validation.required', 'blocking', true);
  end if;
  if v_age < 0 or v_age > 110 then
    return pg_catalog.jsonb_build_object('key', 'validation.invalidDate', 'blocking', true);
  end if;
  if v_age < app.limit('MIN_AGE') then
    return pg_catalog.jsonb_build_object('key', 'signup.errors.tooYoung', 'blocking', true);
  end if;
  if p_type in ('advisor', 'parent') and v_age < 18 then
    return pg_catalog.jsonb_build_object('key', 'signup.errors.adultRequired', 'blocking', true);
  end if;
  if p_type = 'active' and v_age >= 21 then
    return pg_catalog.jsonb_build_object('key', 'signup.checks.activeTooOld', 'blocking', false);
  end if;
  if p_type = 'senior' and v_age < 21 then
    return pg_catalog.jsonb_build_object('key', 'signup.checks.seniorTooYoung', 'blocking', false);
  end if;
  return null;
end $$;

-- Age band for event planning (ageBandOf in domain/rules/onboarding.ts).
create function internal.age_band(p_birth date) returns text
language sql stable set search_path = '' as $$
  select case
    when internal.age_on(p_birth, internal.today()) is null or internal.age_on(p_birth, internal.today()) < 0 then null
    when internal.age_on(p_birth, internal.today()) < 18 then '14_17'
    when internal.age_on(p_birth, internal.today()) < 21 then '18_20'
    when internal.age_on(p_birth, internal.today()) < 30 then '21_29'
    else '30_plus' end
$$;

-- ---------------------------------------------------------------------------------------------
-- The only activation path. Called by verification_decide (approve) and by the pre-approved branch of
-- signup_finalize. p_actor is the verifier or the inviter; it must hold account.verify over the
-- applicant's chapter (checked by the callers) and, for a parent, over the child's chapter (checked
-- here). Writes the account.approved audit row and notifies the member.
-- ---------------------------------------------------------------------------------------------
create function internal.activate_pending(p_uid uuid, p_actor uuid, p_via text, p_request_id uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.members%rowtype;
  r public.signup_requests%rowtype;
  v_child public.members%rowtype;
  v_birth date;
  v_problem jsonb;
  v_dem text;
  v_children uuid[] := '{}';
begin
  select * into m from public.members where user_id = p_uid for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if m.status <> 'pending' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  select * into r from public.signup_requests where user_id = p_uid for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;

  select p.birth_date into v_birth from public.member_private p where p.user_id = p_uid;
  v_problem := internal.accounts_age_problem(m.member_type, v_birth);
  if v_problem is not null and (v_problem ->> 'blocking')::boolean then
    perform internal.raise_validation(v_problem ->> 'key', pg_catalog.jsonb_build_object('field', 'birthDate'));
  end if;

  if m.member_type = 'parent' then
    -- The child is resolved server-side (bug 1): active, not a parent, matched by DeM ID.
    select c.* into v_child from public.members c
     where upper(c.dem_id) = upper(r.child_dem_id) and c.member_type <> 'parent' and c.status = 'active'
       and c.user_id <> p_uid;
    if not found then
      perform internal.raise_conflict('signup.errors.childNotFound');
    end if;
    if p_actor is not null
       and not internal.can_for(p_actor, 'account.verify', pg_catalog.jsonb_build_object('chapterId', v_child.chapter_id), internal.now()) then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
    end if;
    -- Link first; the foundation trigger accepts a parent that is pending or active and an active child.
    perform internal.link_parent_child(p_uid, v_child.user_id, 'verification', p_actor);
    v_children := array[v_child.user_id];
    v_dem := null;
  else
    v_dem := upper(r.claimed_dem_id);
    if v_dem is null or not internal.valid_dem_id(v_dem) then
      perform internal.raise_validation('signup.errors.demIdRequired', pg_catalog.jsonb_build_object('field', 'demId'));
    end if;
    if exists (select 1 from public.members o where upper(o.dem_id) = v_dem and o.user_id <> p_uid) then
      perform internal.raise_conflict('accounts.errors.demIdTaken');
    end if;
  end if;

  update public.members
     set status = 'active', dem_id = v_dem, joined_at = internal.today(),
         status_changed_at = internal.now(), status_changed_by = p_actor, status_reason = null
   where user_id = p_uid;
  insert into public.member_status_events (user_id, from_status, to_status, reason, actor_id, request_id)
  values (p_uid, 'pending', 'active', p_via, p_actor, p_request_id);
  delete from public.signup_requests where user_id = p_uid;

  perform internal.audit_append('account.approved', 'member', p_uid::text, m.chapter_id, p_uid,
    'messages.audit.accountApproved', pg_catalog.jsonb_build_object('name', m.display_name_en),
    pg_catalog.jsonb_build_object('memberType', m.member_type, 'linkedChildIds', pg_catalog.to_jsonb(v_children), 'via', p_via),
    p_actor, p_actor is null, p_request_id);
  perform internal.notify_users(array[p_uid], 'account', 'messages.notifications.accountVerified', '{}', null, p_actor);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Insights suppression (k rule). p_raw holds exact counts:
--   {members, respondents, interests{..}, availability{..}, ageBands{..}, helpOffers{..}}
-- Rules: population below k suppresses everything; every cell below k is null; respondents below k
-- nulls all answer counts; the four age bands are never merged: when exactly one band is suppressed
-- the next smallest is suppressed too (complementary suppression).
-- ---------------------------------------------------------------------------------------------
create function internal.suppress_insights(p_raw jsonb, p_k int) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_members int := (p_raw ->> 'members')::int;
  v_resp int := (p_raw ->> 'respondents')::int;
  v_out jsonb;
  v_group text;
  v_cells jsonb;
  v_hidden int;
  v_key text;
  v_cell record;
begin
  if v_members < p_k then
    v_out := pg_catalog.jsonb_build_object('members', null, 'respondents', null);
    foreach v_group in array array['interests', 'availability', 'ageBands', 'helpOffers'] loop
      v_cells := '{}'::jsonb;
      for v_cell in select e.key from pg_catalog.jsonb_each(p_raw -> v_group) e loop
        v_cells := v_cells || pg_catalog.jsonb_build_object(v_cell.key, null);
      end loop;
      v_out := v_out || pg_catalog.jsonb_build_object(v_group, v_cells);
    end loop;
    return v_out || pg_catalog.jsonb_build_object('suppressed', true);
  end if;

  v_out := pg_catalog.jsonb_build_object('members', v_members, 'respondents', case when v_resp < p_k then null else v_resp end);
  foreach v_group in array array['interests', 'availability', 'ageBands', 'helpOffers'] loop
    v_cells := '{}'::jsonb;
    v_hidden := 0;
    for v_cell in select e.key, (e.value #>> '{}')::int as n from pg_catalog.jsonb_each(p_raw -> v_group) e loop
      if v_cell.n < p_k or (v_group <> 'ageBands' and v_resp < p_k) then
        v_cells := v_cells || pg_catalog.jsonb_build_object(v_cell.key, null);
        v_hidden := v_hidden + 1;
      else
        v_cells := v_cells || pg_catalog.jsonb_build_object(v_cell.key, v_cell.n);
      end if;
    end loop;
    if v_group = 'ageBands' and v_hidden = 1 then
      -- complementary suppression: hide the smallest remaining band as well
      select e.key into v_key from pg_catalog.jsonb_each(p_raw -> v_group) e
       where (v_cells -> e.key) <> 'null'::jsonb
       order by (e.value #>> '{}')::int, e.key limit 1;
      if v_key is not null then
        v_cells := v_cells || pg_catalog.jsonb_build_object(v_key, null);
      end if;
    end if;
    v_out := v_out || pg_catalog.jsonb_build_object(v_group, v_cells);
  end loop;
  return v_out || pg_catalog.jsonb_build_object('suppressed', false);
end $$;

revoke all on function internal.hash_equals(bytea, bytea), internal.rate_limit_hit(text, text, int),
  internal.valid_dem_id(text), internal.today(), internal.accounts_age_problem(text, date), internal.age_band(date),
  internal.activate_pending(uuid, uuid, text, uuid), internal.suppress_insights(jsonb, int)
  from public, anon, authenticated;
