-- Write RPCs of the people registry (M2d.1): person_update and person_set_wave (person.manage), waves_list,
-- wave_preview and wave_close (wave.manage: the sysadmin only), and service_wave_claim_batch (service role: the
-- M2d.9 function sends the links; the raw token is returned once and never persists). Every refusal happens
-- before any write; every write is audited in the same transaction with ids, counts and field names only.

-- May the person be sent a claim link? Not claimed, an e-mail address on file and a DeM ID (an account needs one
-- at activation: a person who is not in eScribe yet is counted separately by wave_preview).
create function internal.wave_eligible(p public.person_records) returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.person_claim_state(p) in ('unclaimed', 'lost')
     and p.email is not null and pg_catalog.btrim(p.email::text) <> ''
     and p.dem_id is not null
$$;

create function public.person_update(p_id uuid, p jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text;
  v_replay boolean;
  o public.person_records%rowtype;
  n public.person_records%rowtype;
  v_state text;
  v_fields text[] := '{}';
  v_str text;
  v_chapter uuid;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('person.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'person.updated');
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' or p = '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('changes', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p) k loop
    if v_key not in ('firstNameEn', 'lastNameEn', 'middleNameEn', 'firstNameBg', 'lastNameBg', 'middleNameBg', 'chapterId', 'memberType',
                     'diStatus', 'advisorStatus', 'positions', 'email', 'phone', 'addressLine', 'city', 'postalCode', 'country',
                     'birthDate', 'demId') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;

  select * into o from public.person_records x where x.id = p_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  v_state := internal.person_claim_state(o);
  if v_state in ('claimed', 'minor_waiting')
     and p ?| array['email', 'phone', 'addressLine', 'city', 'postalCode', 'country', 'birthDate'] then
    perform internal.raise_conflict('peopleDb.errors.claimedContact');
  end if;
  if p ? 'demId' then
    if not app.can_anywhere('system.manage') then
      perform internal.raise_forbidden('peopleDb.errors.demIdSysadminOnly', 'permission_denied');
    end if;
    if o.dem_id is not null then
      perform internal.raise_conflict('peopleDb.errors.demIdSet');
    end if;
  end if;
  if v_replay then
    return internal.person_json(o);
  end if;

  n := o;
  if p ? 'firstNameEn' then n.first_name_en := internal.people_text(p, 'firstNameEn'); end if;
  if p ? 'lastNameEn' then n.last_name_en := internal.people_text(p, 'lastNameEn'); end if;
  if n.first_name_en is null or n.last_name_en is null then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('name', 'required'));
  end if;
  if p ? 'middleNameEn' then n.middle_name_en := internal.people_text(p, 'middleNameEn'); end if;
  if p ? 'firstNameBg' then n.first_name_bg := internal.people_text(p, 'firstNameBg'); end if;
  if p ? 'lastNameBg' then n.last_name_bg := internal.people_text(p, 'lastNameBg'); end if;
  if p ? 'middleNameBg' then n.middle_name_bg := internal.people_text(p, 'middleNameBg'); end if;
  if p ? 'chapterId' then
    v_chapter := internal.try_uuid(p ->> 'chapterId');
    if v_chapter is null or not exists (select 1 from public.chapters c where c.id = v_chapter) then
      perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('chapterId', 'invalid'));
    end if;
    n.chapter_id := v_chapter;
  end if;
  if p ? 'memberType' then
    if coalesce(p ->> 'memberType', '') not in ('active', 'senior', 'advisor') then
      perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('memberType', 'invalid'));
    end if;
    n.member_type := p ->> 'memberType';
  end if;
  if p ? 'diStatus' then n.di_status := internal.people_text(p, 'diStatus'); end if;
  if p ? 'advisorStatus' then n.advisor_status := internal.people_text(p, 'advisorStatus'); end if;
  if p ? 'positions' then
    n.positions := internal.people_array(p -> 'positions', 0, 'positions', 20);
  end if;
  if p ? 'email' then
    v_str := pg_catalog.lower(internal.people_text(p, 'email'));
    if v_str is not null and (v_str !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or pg_catalog.char_length(v_str) > 254) then
      perform internal.raise_validation('validation.invalidEmail', pg_catalog.jsonb_build_object('email', 'invalid'));
    end if;
    n.email := v_str;
  end if;
  if p ? 'phone' then n.phone := internal.people_text(p, 'phone'); end if;
  if p ? 'addressLine' then n.address_line := internal.people_text(p, 'addressLine'); end if;
  if p ? 'city' then n.city := internal.people_text(p, 'city'); end if;
  if p ? 'postalCode' then n.postal_code := internal.people_text(p, 'postalCode'); end if;
  if p ? 'country' then n.country := internal.people_text(p, 'country'); end if;
  if p ? 'birthDate' then
    n.birth_date := internal.people_date(p ->> 'birthDate', 0, 'birthDate');
    n.birth_date_self_declared := false;
    if n.birth_date is not null and internal.age_on(n.birth_date, internal.sofia_date()) not between 0 and 110 then
      perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('birthDate', 'invalid'));
    end if;
  end if;
  if p ? 'demId' then
    v_str := pg_catalog.upper(internal.people_text(p, 'demId'));
    if v_str is null or v_str !~ '^[0-9A-Za-z-]{3,20}$' then
      perform internal.raise_validation('signup.errors.demIdFormat', pg_catalog.jsonb_build_object('demId', 'invalid'));
    end if;
    if exists (select 1 from public.person_records x where pg_catalog.upper(x.dem_id) = v_str and x.id <> o.id)
       or exists (select 1 from public.members m where pg_catalog.upper(m.dem_id) = v_str) then
      perform internal.raise_conflict('peopleDb.errors.demIdTaken');
    end if;
    n.dem_id := v_str;
  end if;

  -- changed field names only
  if n.first_name_en is distinct from o.first_name_en then v_fields := pg_catalog.array_append(v_fields, 'firstNameEn'); end if;
  if n.last_name_en is distinct from o.last_name_en then v_fields := pg_catalog.array_append(v_fields, 'lastNameEn'); end if;
  if n.middle_name_en is distinct from o.middle_name_en then v_fields := pg_catalog.array_append(v_fields, 'middleNameEn'); end if;
  if n.first_name_bg is distinct from o.first_name_bg then v_fields := pg_catalog.array_append(v_fields, 'firstNameBg'); end if;
  if n.last_name_bg is distinct from o.last_name_bg then v_fields := pg_catalog.array_append(v_fields, 'lastNameBg'); end if;
  if n.middle_name_bg is distinct from o.middle_name_bg then v_fields := pg_catalog.array_append(v_fields, 'middleNameBg'); end if;
  if n.chapter_id is distinct from o.chapter_id then v_fields := pg_catalog.array_append(v_fields, 'chapterId'); end if;
  if n.member_type is distinct from o.member_type then v_fields := pg_catalog.array_append(v_fields, 'memberType'); end if;
  if n.di_status is distinct from o.di_status then v_fields := pg_catalog.array_append(v_fields, 'diStatus'); end if;
  if n.advisor_status is distinct from o.advisor_status then v_fields := pg_catalog.array_append(v_fields, 'advisorStatus'); end if;
  if n.positions is distinct from o.positions then v_fields := pg_catalog.array_append(v_fields, 'positions'); end if;
  if n.email is distinct from o.email then v_fields := pg_catalog.array_append(v_fields, 'email'); end if;
  if n.phone is distinct from o.phone then v_fields := pg_catalog.array_append(v_fields, 'phone'); end if;
  if n.address_line is distinct from o.address_line then v_fields := pg_catalog.array_append(v_fields, 'addressLine'); end if;
  if n.city is distinct from o.city then v_fields := pg_catalog.array_append(v_fields, 'city'); end if;
  if n.postal_code is distinct from o.postal_code then v_fields := pg_catalog.array_append(v_fields, 'postalCode'); end if;
  if n.country is distinct from o.country then v_fields := pg_catalog.array_append(v_fields, 'country'); end if;
  if n.birth_date is distinct from o.birth_date then v_fields := pg_catalog.array_append(v_fields, 'birthDate'); end if;
  if n.dem_id is distinct from o.dem_id then v_fields := pg_catalog.array_append(v_fields, 'demId'); end if;

  update public.person_records set
    first_name_en = n.first_name_en, last_name_en = n.last_name_en, middle_name_en = n.middle_name_en,
    first_name_bg = n.first_name_bg, last_name_bg = n.last_name_bg, middle_name_bg = n.middle_name_bg,
    chapter_id = n.chapter_id, member_type = n.member_type, di_status = n.di_status, advisor_status = n.advisor_status,
    positions = n.positions, email = n.email, phone = n.phone, address_line = n.address_line, city = n.city,
    postal_code = n.postal_code, country = n.country, birth_date = n.birth_date,
    birth_date_self_declared = n.birth_date_self_declared, dem_id = n.dem_id
   where id = o.id returning * into n;
  perform internal.audit_append('person.updated', 'person', o.id::text, n.chapter_id, null, 'peopleDb.audit.updated', '{}',
    pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields)), null, false, p_request_id);
  return internal.person_json(n);
end $$;

create function public.person_set_wave(p_ids uuid[], p_wave smallint, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_count int;
  v_ids uuid[];
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('person.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'wave.assigned');
  if p_ids is null or pg_catalog.cardinality(p_ids) < 1 or pg_catalog.cardinality(p_ids) > internal.people_const('SET_WAVE_MAX') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('ids', 'size'));
  end if;
  if p_wave is not null and p_wave not between 1 and 3 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('wave', 'invalid'));
  end if;
  select pg_catalog.array_agg(distinct x.id) into v_ids from public.person_records x where x.id = any (p_ids);
  v_count := coalesce(pg_catalog.cardinality(v_ids), 0);
  if v_count <> (select pg_catalog.count(distinct i) from pg_catalog.unnest(p_ids) i) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not v_replay then
    update public.person_records set rollout_wave = p_wave, wave_assigned_by = case when p_wave is null then null else v_uid end
     where id = any (v_ids);
    perform internal.audit_append('wave.assigned', 'wave', coalesce(p_wave::text, 'none'), null, null, 'peopleDb.audit.waveAssigned', '{}',
      pg_catalog.jsonb_build_object('count', v_count, 'wave', p_wave), null, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('updated', v_count, 'wave', p_wave);
end $$;

create function public.waves_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('wave.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'wave', w.wave,
             'label', internal.loc(w.label_en, w.label_bg),
             'opensOn', w.opens_on,
             'status', w.status,
             'openedAt', case when w.opened_at is null then null else internal.iso(w.opened_at) end,
             'peopleCount', (select pg_catalog.count(*) from public.person_records p where p.rollout_wave = w.wave)::int,
             'claimedCount', (select pg_catalog.count(*) from public.person_records p
                               where p.rollout_wave = w.wave and internal.person_claim_state(p) in ('claimed', 'minor_waiting'))::int,
             'invitedCount', (select pg_catalog.count(*) from public.person_records p
                               where p.rollout_wave = w.wave and internal.person_claim_state(p) = 'invited')::int) order by w.wave)
      from public.rollout_waves w), '[]'::jsonb);
end $$;

-- Counts only: nothing that identifies a person.
create function public.wave_preview(p_wave smallint, p_filter jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapter uuid := internal.try_uuid(p_filter ->> 'chapterId');
  v_in int := 0;
  v_eligible int := 0;
  v_no_email int := 0;
  v_no_dem int := 0;
  v_invited int := 0;
  v_claimed int := 0;
  v_minors int := 0;
  v_per jsonb := '[]'::jsonb;
  p public.person_records%rowtype;
  v_state text;
  v_age int;
  v_ok boolean;
  v_chapters jsonb := '{}'::jsonb;
  r record;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('wave.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p_wave is null or not exists (select 1 from public.rollout_waves w where w.wave = p_wave) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  for p in select * from public.person_records x where x.rollout_wave = p_wave and (v_chapter is null or x.chapter_id = v_chapter) loop
    v_in := v_in + 1;
    v_state := internal.person_claim_state(p);
    v_ok := false;
    if v_state in ('claimed', 'minor_waiting') then
      v_claimed := v_claimed + 1;
    elsif v_state = 'invited' then
      v_invited := v_invited + 1;
    elsif p.email is null or pg_catalog.btrim(p.email::text) = '' then
      v_no_email := v_no_email + 1;
    elsif p.dem_id is null then
      v_no_dem := v_no_dem + 1;
    else
      v_ok := true;
      v_eligible := v_eligible + 1;
      v_age := internal.person_age(p);
      if v_age is not null and v_age < app.limit('ADULT_AGE') then
        v_minors := v_minors + 1;
      end if;
    end if;
    v_chapters := pg_catalog.jsonb_set(v_chapters, array[p.chapter_id::text],
      pg_catalog.jsonb_build_object('inWave', coalesce((v_chapters -> p.chapter_id::text ->> 'inWave')::int, 0) + 1,
                                    'eligible', coalesce((v_chapters -> p.chapter_id::text ->> 'eligible')::int, 0) + case when v_ok then 1 else 0 end), true);
  end loop;
  for r in select c.id, c.name_en, c.name_bg from public.chapters c where v_chapters ? c.id::text order by c.name_en, c.id loop
    v_per := v_per || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'chapterId', r.id, 'name', internal.loc(r.name_en, r.name_bg),
      'inWave', (v_chapters -> r.id::text ->> 'inWave')::int, 'eligible', (v_chapters -> r.id::text ->> 'eligible')::int));
  end loop;
  return pg_catalog.jsonb_build_object('wave', p_wave, 'inWave', v_in, 'eligible', v_eligible, 'withoutEmail', v_no_email,
    'withoutDemId', v_no_dem, 'alreadyInvited', v_invited, 'alreadyClaimed', v_claimed, 'minorsAmongEligible', v_minors,
    'perChapter', v_per);
end $$;

create function public.wave_close(p_wave smallint, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  w public.rollout_waves%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('wave.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'wave.closed');
  select * into w from public.rollout_waves x where x.wave = p_wave for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not v_replay then
    if w.status = 'closed' then
      perform internal.raise_conflict('peopleDb.errors.waveClosed');
    end if;
    update public.rollout_waves set status = 'closed' where wave = p_wave returning * into w;
    perform internal.audit_append('wave.closed', 'wave', p_wave::text, null, null, 'peopleDb.audit.waveClosed', '{}',
      pg_catalog.jsonb_build_object('wave', p_wave), null, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('wave', w.wave, 'status', w.status);
end $$;

-- ---------------------------------------------------------------------------------------------
-- service_wave_claim_batch: opens a wave (the first call) and sends claim links to its eligible people, or
-- reminds the invited ones. At most WAVE_BATCH_MAX per call; p_filter.personIds (at most five) names people (the
-- "Send link now" action). Returns [{invitationId, token, personId}] once: only the hash is stored.
-- ---------------------------------------------------------------------------------------------
create function public.service_wave_claim_batch(p_wave smallint, p_actor uuid, p_filter jsonb default '{}', p_request_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reminder boolean := coalesce((p_filter ->> 'reminder')::boolean, false);
  v_chapter uuid := internal.try_uuid(p_filter ->> 'chapterId');
  v_ids uuid[];
  v_named boolean := false;
  v_action text;
  v_replay boolean;
  w public.rollout_waves%rowtype;
  p public.person_records%rowtype;
  v_inv public.invitations%rowtype;
  v_actor public.members%rowtype;
  v_token text;
  v_out jsonb := '[]'::jsonb;
  v_sent int := 0;
  v_age int;
  v_state text;
  v_expires timestamptz := internal.now() + pg_catalog.make_interval(days => internal.people_const('CLAIM_TTL_DAYS'));
begin
  if not internal.people_actor_ok(p_actor, 'system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_action := case when v_reminder then 'wave.reminded' else 'wave.opened' end;
  v_replay := internal.audit_replay(p_actor, p_request_id, v_action);
  if p_filter is null or pg_catalog.jsonb_typeof(p_filter) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('filter', 'object'));
  end if;
  if p_filter ? 'personIds' then
    if pg_catalog.jsonb_typeof(p_filter -> 'personIds') <> 'array'
       or pg_catalog.jsonb_array_length(p_filter -> 'personIds') > internal.people_const('WAVE_PERSON_IDS_MAX')
       or pg_catalog.jsonb_array_length(p_filter -> 'personIds') < 1 then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('personIds', 'size'));
    end if;
    select pg_catalog.array_agg(internal.try_uuid(x)) into v_ids from pg_catalog.jsonb_array_elements_text(p_filter -> 'personIds') x;
    if pg_catalog.array_position(v_ids, null) is not null then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('personIds', 'invalid'));
    end if;
    v_named := true;
  end if;
  select * into w from public.rollout_waves x where x.wave = p_wave for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if w.status = 'closed' then
    perform internal.raise_conflict('peopleDb.errors.waveClosed');
  end if;
  if (v_named or v_reminder) and w.status <> 'open' then
    perform internal.raise_conflict('peopleDb.errors.waveNotOpen');
  end if;
  if v_replay then
    return '[]'::jsonb;
  end if;
  select * into v_actor from public.members m where m.user_id = p_actor;

  -- Refusals for named people come before any write.
  if v_reminder and v_named then
    for p in select * from public.person_records x where x.id = any (v_ids) and x.rollout_wave = p_wave loop
      if internal.person_claim_state(p) = 'invited' then
        if p.claim_send_count > internal.people_const('REMINDER_MAX') then
          perform internal.raise_conflict('peopleDb.errors.reminderLimit');
        end if;
        if p.claim_sent_at > internal.now() - pg_catalog.make_interval(days => internal.people_const('REMINDER_GAP_DAYS')) then
          perform internal.raise_conflict('peopleDb.errors.reminderTooSoon');
        end if;
      end if;
    end loop;
  end if;

  for p in
    select * from public.person_records x
     where x.rollout_wave = p_wave
       and (v_ids is null or x.id = any (v_ids))
       and (v_chapter is null or x.chapter_id = v_chapter)
     order by x.id
       for update skip locked
  loop
    exit when v_sent >= internal.people_const('WAVE_BATCH_MAX');
    v_state := internal.person_claim_state(p);
    v_token := internal.new_invitation_token();
    if v_reminder then
      continue when v_state <> 'invited'
        or p.claim_send_count > internal.people_const('REMINDER_MAX')
        or p.claim_sent_at > internal.now() - pg_catalog.make_interval(days => internal.people_const('REMINDER_GAP_DAYS'));
      update public.invitations set token_hash = internal.invitation_token_hash(v_token), expires_at = v_expires
       where person_id = p.id and kind = 'claim' and status = 'pending' and expires_at > internal.now()
      returning * into v_inv;
    else
      continue when not internal.wave_eligible(p);
      -- a lapsed claim invitation of this person or address is closed; any other pending one keeps the address
      update public.invitations set status = 'revoked', revoked_at = internal.now()
       where status = 'pending' and expires_at <= internal.now() and kind <> 'staff' and (person_id = p.id or email = p.email);
      continue when exists (select 1 from public.invitations i where i.status = 'pending' and i.email = p.email);
      v_age := internal.person_age(p);
      insert into public.invitations (token_hash, email, first_name, last_name, member_type, chapter_id, dem_id, invited_by, inviter_name,
                                      pre_approved, expires_at, kind, person_id)
      values (internal.invitation_token_hash(v_token), p.email, pg_catalog.left(p.first_name_en, 60), pg_catalog.left(p.last_name_en, 60),
              p.member_type, p.chapter_id, pg_catalog.upper(p.dem_id), p_actor,
              internal.loc(v_actor.display_name_en, v_actor.display_name_bg),
              not (v_age is not null and v_age < app.limit('ADULT_AGE')), v_expires, 'claim', p.id)
      returning * into v_inv;
    end if;
    update public.person_records set claim_sent_at = internal.now(), claim_send_count = claim_send_count + 1 where id = p.id;
    v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('invitationId', v_inv.id, 'token', v_token, 'personId', p.id));
    v_sent := v_sent + 1;
  end loop;

  if not v_reminder and w.status = 'planned' then
    update public.rollout_waves set status = 'open', opened_at = internal.now(), opened_by = p_actor where wave = p_wave;
  end if;
  perform internal.audit_append(v_action, 'wave', p_wave::text, null, null,
    case when v_reminder then 'peopleDb.audit.waveReminded' else 'peopleDb.audit.waveOpened' end, '{}',
    pg_catalog.jsonb_build_object('wave', p_wave, 'count', v_sent), p_actor, false, p_request_id);
  return v_out;
end $$;

revoke all on function internal.wave_eligible(public.person_records) from public, anon, authenticated;
revoke all on function public.person_update(uuid, jsonb, uuid), public.person_set_wave(uuid[], smallint, uuid), public.waves_list(),
  public.wave_preview(smallint, jsonb), public.wave_close(smallint, uuid) from public, anon;
grant execute on function public.person_update(uuid, jsonb, uuid), public.person_set_wave(uuid[], smallint, uuid), public.waves_list(),
  public.wave_preview(smallint, jsonb), public.wave_close(smallint, uuid) to authenticated;
revoke all on function public.service_wave_claim_batch(smallint, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.service_wave_claim_batch(smallint, uuid, jsonb, uuid) to service_role;
