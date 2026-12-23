-- Review fixes for M2d (people-db): who a pending parent may act for, and one audit row per promoted person record.
--
-- 1. A pending parent was matched to a child by the child's DeM ID the parent typed at signup (rank 3 of
--    internal.minor_parent_of). That value is unverified, so a forged signup could read a child's display name and
--    write the child's consents. For a PENDING parent the trusted linkage is now only:
--      rank 1  the parent e-mail the child typed, matched to the parent's account e-mail;
--      rank 2  an open admin or minor_claim parent_child_links row.
--    minor_review_list and minor_review_decide keep minor_parent_of (rank 3 included): the administrator's approval
--    is the trust step. An ACTIVE parent keeps the earlier behaviour (an open link or any rank of minor_parent_of).
-- 2. service_event_import: `restricted` on an imported past event hides the participants and the summary, not the
--    event. The importer refuses photos for such rows.
-- 3. senior_transition_run: one member.promoted_senior row per person record promoted without an account.

create function internal.minor_parent_trusted_of(p_child uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select x.user_id from (
    select pm.user_id, 1 as rank
      from public.members pm
      join public.member_private pmp on pmp.user_id = pm.user_id
     where pm.member_type = 'parent' and pm.status in ('pending', 'active')
       and pmp.email = (select pr.parent_email from public.person_records pr where pr.claimed_user_id = p_child)
    union all
    select l.parent_id, 2
      from public.parent_child_links l
      join public.members pm on pm.user_id = l.parent_id
     where l.child_id = p_child and l.ended_at is null and l.source in ('admin', 'minor_claim')
       and pm.member_type = 'parent' and pm.status in ('pending', 'active')
  ) x order by x.rank limit 1
$$;

-- Trusted linkage between one parent and one child (the child's own parent e-mail, or an administrator's link).
create function internal.parent_child_trusted(p_parent uuid, p_child uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(internal.minor_parent_trusted_of(p_child) = p_parent, false)
      or exists (select 1 from public.parent_child_links l
                  where l.parent_id = p_parent and l.child_id = p_child and l.ended_at is null and l.source in ('admin', 'minor_claim'))
$$;

-- May this parent read and act for this child? A pending parent: trusted linkage only. An active parent: as before.
create function internal.parent_may_act_for(p_parent uuid, p_child uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when (select m.status from public.members m where m.user_id = p_parent) = 'active'
      then coalesce(internal.minor_parent_of(p_child) = p_parent, false)
           or exists (select 1 from public.parent_child_links l where l.parent_id = p_parent and l.child_id = p_child and l.ended_at is null)
    else internal.parent_child_trusted(p_parent, p_child)
  end
$$;
revoke all on function internal.minor_parent_trusted_of(uuid), internal.parent_child_trusted(uuid, uuid), internal.parent_may_act_for(uuid, uuid)
  from public, anon, authenticated;

create or replace function internal.pending_parent_awaiting_consent(p_uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.members p
      join public.members c on c.member_type <> 'parent' and c.status = 'pending'
     where p.user_id = p_uid and p.member_type = 'parent' and p.status = 'pending'
       and internal.child_age(c.user_id) < app.limit('PARENT_CONSENT_AGE')
       and internal.parent_child_trusted(p.user_id, c.user_id))
$$;
revoke all on function internal.pending_parent_awaiting_consent(uuid) from public, anon, authenticated;

create or replace function public.my_parent_children() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.member_type = 'parent' and m.status in ('pending', 'active')) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'id', c.user_id,
             'displayName', internal.loc(c.display_name_en, c.display_name_bg),
             'parentConsent', case when internal.child_age(c.user_id) is null or internal.child_age(c.user_id) >= app.limit('PARENT_CONSENT_AGE') then 'not_needed'
                                   when internal.parent_consent_exists(c.user_id) then 'given'
                                   else 'needed' end) order by c.user_id)
      from public.members c
     where c.member_type <> 'parent' and c.status in ('pending', 'active')
       and internal.parent_may_act_for(v_uid, c.user_id)), '[]'::jsonb);
end $$;

create or replace function public.parent_consent_give(p_child_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  c public.members%rowtype;
  v_batch uuid := pg_catalog.gen_random_uuid();
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.member_type = 'parent' and m.status in ('pending', 'active')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'parent.consent_given');
  select * into c from public.members x where x.user_id = p_child_id for update;
  if not found or c.member_type = 'parent' or c.status not in ('pending', 'active')
     or not internal.parent_may_act_for(v_uid, p_child_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if internal.child_age(p_child_id) >= app.limit('PARENT_CONSENT_AGE') then
    perform internal.raise_conflict('peopleDb.errors.childGivesOwnConsent');
  end if;
  if not v_replay and not internal.parent_consent_exists(p_child_id) then
    insert into public.member_consents (user_id, kind, version, granted, accepted_at, batch_id, given_by_user_id)
    select p_child_id, d.kind, d.version, true, internal.now(), v_batch, v_uid
      from public.consent_documents d where d.is_current;
    perform internal.audit_append('parent.consent_given', 'member', p_child_id::text, c.chapter_id, p_child_id,
      'peopleDb.audit.parentConsentGiven', '{}', pg_catalog.jsonb_build_object('count', 3), null, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('childId', p_child_id, 'given', true);
end $$;

create or replace function internal.senior_transition_run(p_at timestamptz default internal.now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_date date := internal.sofia_date(p_at);
  v_age int := app.limit('SENIOR_AGE');
  m record;
  v_members int := 0;
  v_people int := 0;
  r record;
begin
  for m in
    select mm.user_id, mm.chapter_id, mm.language, mm.first_name_en, mm.first_name_bg
      from public.members mm
      join public.member_private mp on mp.user_id = mm.user_id
     where mm.status = 'active' and mm.member_type = 'active' and internal.age_on(mp.birth_date, v_date) >= v_age
     order by mm.user_id
       for update of mm skip locked
  loop
    update public.members set member_type = 'senior' where user_id = m.user_id;
    perform internal.audit_append('member.promoted_senior', 'member', m.user_id::text, m.chapter_id, m.user_id,
      'peopleDb.audit.promotedSenior', '{}', '{}', null, true);
    if not exists (select 1 from public.email_outbox o where o.user_id = m.user_id and o.key = 'peopleDb.notifications.seniorCongrats') then
      insert into public.email_outbox (user_id, category, key, params, mode)
      values (m.user_id, 'account', 'peopleDb.notifications.seniorCongrats',
              pg_catalog.jsonb_build_object('firstName', pg_catalog.jsonb_build_object('en', m.first_name_en, 'bg', m.first_name_bg),
                                            'language', m.language, 'link', '/helpdesk?new=1&subject=advisor'),
              'immediate');
    end if;
    v_members := v_members + 1;
  end loop;

  -- a person with no account (never claimed, or whose claim was erased): the record's own date decides; with no
  -- birth date the majority date plus the years between the adult age and the senior age does
  for r in
    update public.person_records p set member_type = 'senior'
     where p.member_type = 'active'
       and not exists (select 1 from public.members x where x.user_id = p.claimed_user_id)
       and (case when p.birth_date is not null then internal.age_on(p.birth_date, v_date) >= v_age
               when p.majority_on is not null then internal.age_on(p.majority_on, v_date) >= v_age - app.limit('ADULT_AGE')
               else false end)
    returning p.id, p.chapter_id
  loop
    -- ids only; the counts-only metadata names no person
    perform internal.audit_append('member.promoted_senior', 'person', r.id::text, r.chapter_id, null,
      'peopleDb.audit.promotedSenior', '{}', pg_catalog.jsonb_build_object('count', 1), null, true);
    v_people := v_people + 1;
  end loop;
  return pg_catalog.jsonb_build_object('promotedMembers', v_members, 'promotedPeople', v_people);
end $$;

comment on function public.service_event_import(jsonb, uuid, uuid) is
  'The one door for scripts/events-import (service role). restricted = participants only: it hides the participants and the summary of a past event, not the event. The importer refuses photos for a restricted row.';

-- The claim wizard (chapter and birth-date questions) belongs to a claimed person record. A parent never has one
-- (person_records.member_type has no parent value; a parent signs up through a minor_claim or a self-signup), so the
-- three RPCs now refuse a parent outright. Bodies are the 20260101930150 ones with the member_type condition added.
create or replace function public.claim_chapter_options() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.member_type <> 'parent' and m.status in ('pending', 'active')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not exists (select 1 from public.person_records p where p.claimed_user_id = v_uid and p.needs_chapter) then
    return '[]'::jsonb;
  end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', internal.loc(c.name_en, c.name_bg)) order by c.name_en, c.id)
                     from public.chapters c where c.kind = 'chapter' and c.status = 'active'), '[]'::jsonb);
end $$;

create or replace function public.claim_chapter_pick(p_chapter uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  pr public.person_records%rowtype;
  v_replay boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.member_type <> 'parent' and m.status in ('pending', 'active')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'person.chapter_picked');
  select * into pr from public.person_records x where x.claimed_user_id = v_uid for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.claim_json(v_uid);
  end if;
  if not pr.needs_chapter then
    perform internal.raise_conflict('peopleDb.errors.nothingToConfirm');
  end if;
  if p_chapter is null or not exists (select 1 from public.chapters c where c.id = p_chapter and c.kind = 'chapter' and c.status = 'active') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('chapterId', 'invalid'));
  end if;
  update public.person_records set chapter_id = p_chapter, chapter_code = null, needs_chapter = false where id = pr.id;
  update public.members set chapter_id = p_chapter where user_id = v_uid;
  update public.signup_requests set chapter_id = p_chapter where user_id = v_uid;
  perform internal.audit_append('person.chapter_picked', 'member', v_uid::text, p_chapter, v_uid, 'peopleDb.audit.chapterPicked', '{}',
    pg_catalog.jsonb_build_object('chapterId', p_chapter), null, false, p_request_id);
  return internal.claim_json(v_uid);
end $$;

create or replace function public.claim_birth_date_confirm(p_birth_date text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  pr public.person_records%rowtype;
  mp public.member_private%rowtype;
  v_birth date := internal.try_date(p_birth_date);
  v_age int;
  v_replay boolean;
  v_changed boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.member_type <> 'parent' and m.status in ('pending', 'active')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'person.birth_date_confirmed');
  select * into pr from public.person_records x where x.claimed_user_id = v_uid for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.claim_json(v_uid);
  end if;
  if not pr.needs_birth_date_confirm then
    perform internal.raise_conflict('peopleDb.errors.nothingToConfirm');
  end if;
  if v_birth is null then
    perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('birthDate', 'invalid'));
  end if;
  select * into mp from public.member_private x where x.user_id = v_uid for update;
  v_age := internal.age_on(v_birth, internal.sofia_date());
  if v_age is null or v_age < app.limit('MIN_AGE') or v_age > 110 then
    perform internal.raise_validation('signup.errors.tooYoung', pg_catalog.jsonb_build_object('birthDate', 'invalid'));
  end if;
  if v_age < app.limit('ADULT_AGE') and internal.age_on(mp.birth_date, internal.sofia_date()) >= app.limit('ADULT_AGE') then
    perform internal.raise_conflict('peopleDb.errors.birthDateNeedsAdmin');
  end if;
  v_changed := mp.birth_date is distinct from v_birth;
  if v_changed then
    update public.member_private set birth_date = v_birth where user_id = v_uid;
  end if;
  update public.person_records
     set birth_date = v_birth, birth_date_self_declared = true, needs_birth_date_confirm = false
   where id = pr.id;
  perform internal.audit_append('person.birth_date_confirmed', 'member', v_uid::text, pr.chapter_id, v_uid, 'peopleDb.audit.birthDateConfirmed', '{}',
    pg_catalog.jsonb_build_object('changed', v_changed), null, false, p_request_id);
  return internal.claim_json(v_uid);
end $$;

comment on function internal.pending_parent_awaiting_consent(uuid) is
  'True for a pending parent with a pending child under PARENT_CONSENT_AGE reached by trusted linkage only (the parent e-mail the child typed, or an open admin or minor_claim link). A pending session may call get_me, my_subject, my_parent_children and parent_consent_give, and also the claim wizard RPCs claim_chapter_options, claim_chapter_pick and claim_birth_date_confirm, which accept pending accounts but act only on the caller''s own claimed person record (a parent has none, so they refuse a parent). Every table and every can() check still require an active member.';
