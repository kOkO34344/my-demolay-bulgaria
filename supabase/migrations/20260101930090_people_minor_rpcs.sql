-- Minors and parents (M2d.1). A claim of a person under 18 stays pending until a verifier reviews the child and the
-- linked parent together. The verifier needs account.verify over BOTH chapters (M3 decision 17). A parent is found
-- by the address the child gave (person_records.parent_email) or, for a parent who signed up himself, by the
-- child's DeM ID in the parent's request. Nothing here returns a full e-mail address, a phone or a birth date.

-- The parent account (pending or active) that belongs to a minor, or null.
create function internal.minor_parent_of(p_child uuid) returns uuid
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
     where l.child_id = p_child and l.ended_at is null and pm.status in ('pending', 'active')
    union all
    select sr.user_id, 3
      from public.signup_requests sr
      join public.members pm on pm.user_id = sr.user_id
     where pm.member_type = 'parent' and pm.status = 'pending'
       and pg_catalog.upper(sr.child_dem_id) = (select pg_catalog.upper(c.claimed_dem_id) from public.signup_requests c where c.user_id = p_child)
  ) x order by x.rank limit 1
$$;

create function internal.child_age(p_child uuid) returns int
language sql stable security definer set search_path = '' as $$
  select internal.age_on((select mp.birth_date from public.member_private mp where mp.user_id = p_child), internal.sofia_date())
$$;

-- Has a parent given the consents of a child (the three rows of one batch)?
create function internal.parent_consent_exists(p_child uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select pg_catalog.count(distinct c.kind) from public.member_consents c
           where c.user_id = p_child and c.given_by_user_id is not null and c.granted) = 3
$$;

create function public.minor_review_list() returns jsonb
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
  if not app.can_anywhere('account.verify') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(x.j order by x.submitted, x.child_id)
      from (
        select c.user_id as child_id, coalesce(sr.submitted_at, c.created_at) as submitted,
               pg_catalog.jsonb_build_object(
                 'childId', c.user_id,
                 'parentId', par.user_id,
                 'child', pg_catalog.jsonb_build_object('displayName', internal.loc(c.display_name_en, c.display_name_bg),
                                                        'chapterId', c.chapter_id, 'age', internal.child_age(c.user_id), 'memberType', c.member_type),
                 'parent', case when par.user_id is null then null else pg_catalog.jsonb_build_object(
                             'displayName', internal.loc(par.display_name_en, par.display_name_bg), 'chapterId', par.chapter_id,
                             'age', internal.age_on((select mp.birth_date from public.member_private mp where mp.user_id = par.user_id), internal.sofia_date()),
                             'status', par.status) end,
                 'parentAccountExists', par.user_id is not null,
                 'underParentConsentAge', internal.child_age(c.user_id) < app.limit('PARENT_CONSENT_AGE'),
                 'parentConsentExists', internal.parent_consent_exists(c.user_id),
                 'parentEmailDomain', pg_catalog.split_part(coalesce((select pr.parent_email::text from public.person_records pr where pr.claimed_user_id = c.user_id),
                                                                     (select mp.email::text from public.member_private mp where mp.user_id = par.user_id), ''), '@', 2),
                 'status', case when par.user_id is null then 'waiting_parent'
                                when internal.child_age(c.user_id) < app.limit('PARENT_CONSENT_AGE') and not internal.parent_consent_exists(c.user_id) then 'waiting_consent'
                                else 'ready' end,
                 'note', (select pr.minor_review_note from public.person_records pr where pr.claimed_user_id = c.user_id)) as j
          from public.members c
          left join public.signup_requests sr on sr.user_id = c.user_id
          left join lateral (select pm.* from public.members pm where pm.user_id = internal.minor_parent_of(c.user_id)) par on true
         where c.status = 'pending' and c.member_type <> 'parent'
           and internal.child_age(c.user_id) < app.limit('ADULT_AGE')
           and app.can_obj('account.verify', c.chapter_id)
           and (par.user_id is null or app.can_obj('account.verify', par.chapter_id))) x), '[]'::jsonb);
end $$;

create function public.minor_review_decide(p_child_id uuid, p_decision text, p_reason text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_action text;
  v_replay boolean;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  c public.members%rowtype;
  par public.members%rowtype;
  v_parent uuid;
  v_inv uuid[];
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('decision', 'invalid'));
  end if;
  v_action := case p_decision when 'approve' then 'minor.review_approved' else 'minor.review_rejected' end;
  v_replay := internal.audit_replay(v_uid, p_request_id, v_action);
  if p_decision = 'reject' and not v_replay then
    if pg_catalog.char_length(v_reason) < app.limit('MIN_REASON_LENGTH') then
      perform internal.raise_validation('validation.tooShort', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', app.limit('MIN_REASON_LENGTH'))));
    end if;
    if pg_catalog.char_length(v_reason) > 500 then
      perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', 500)));
    end if;
  end if;
  if not app.can_anywhere('account.verify') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select * into c from public.members x where x.user_id = p_child_id for update;
  if not found then
    if v_replay then
      return pg_catalog.jsonb_build_object('childId', p_child_id, 'parentId', null, 'decision', p_decision);
    end if;
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    if not app.can_obj('account.verify', c.chapter_id) then
      perform internal.raise_not_found('dbCore.errors.notFound');
    end if;
    return pg_catalog.jsonb_build_object('childId', p_child_id, 'parentId', internal.minor_parent_of(p_child_id), 'decision', p_decision);
  end if;
  if c.status <> 'pending' or c.member_type = 'parent' or internal.child_age(p_child_id) >= app.limit('ADULT_AGE')
     or not app.can_obj('account.verify', c.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  v_parent := internal.minor_parent_of(p_child_id);
  if v_parent is not null then
    select * into par from public.members x where x.user_id = v_parent for update;
    if not app.can_obj('account.verify', par.chapter_id) then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
    end if;
  end if;

  if p_decision = 'approve' then
    if v_parent is null then
      perform internal.raise_conflict('peopleDb.errors.parentMissing');
    end if;
    if internal.child_age(p_child_id) < app.limit('PARENT_CONSENT_AGE') and not internal.parent_consent_exists(p_child_id) then
      perform internal.raise_conflict('peopleDb.errors.parentConsentMissing');
    end if;
    if par.status = 'pending' and not exists (
         select 1 from public.signup_requests pr, public.signup_requests cr
          where pr.user_id = par.user_id and cr.user_id = p_child_id and pg_catalog.upper(pr.child_dem_id) = pg_catalog.upper(cr.claimed_dem_id)) then
      perform internal.raise_conflict('peopleDb.errors.parentChildMismatch');
    end if;
    -- the child first (a parent is linked to an active child), then the link, then the parent
    perform internal.activate_pending(p_child_id, v_uid, 'minor_review');
    perform internal.link_parent_child(v_parent, p_child_id, 'minor_claim', v_uid);
    if par.status = 'pending' then
      perform internal.activate_pending(v_parent, v_uid, 'minor_review');
    end if;
    perform internal.audit_append('minor.review_approved', 'member', p_child_id::text, c.chapter_id, v_parent,
      'peopleDb.audit.minorApproved', '{}', pg_catalog.jsonb_build_object('decision', 'approve'), null, false, p_request_id);
  else
    perform internal.audit_append('minor.review_rejected', 'member', p_child_id::text, c.chapter_id, p_child_id,
      'peopleDb.audit.minorRejected', '{}', pg_catalog.jsonb_build_object('decision', 'reject', 'reason', v_reason), null, false, p_request_id);
    -- invitations and mail that name the child as the inviter go first, then the parent (only a pending one with
    -- no other open request), then the child; the person record stays and returns to lost
    select pg_catalog.array_agg(i.id) into v_inv from public.invitations i where i.child_user_id = p_child_id and i.kind = 'minor_claim';
    if v_parent is not null and par.status = 'pending' then
      delete from public.signup_requests where user_id = v_parent;
      delete from public.onboarding_answers where user_id = v_parent;
      perform internal.erase_pending_member(v_parent);
    end if;
    if v_inv is not null then
      delete from public.email_outbox where params ->> 'invitationId' = any (select x::text from pg_catalog.unnest(v_inv) x);
      delete from public.signup_drafts where invitation_id = any (v_inv);
      delete from public.invitations where id = any (v_inv);
    end if;
    update public.person_records
       set claim_step = 'confirm', claim_confirmed_at = null, parent_email = null, minor_review_note = null
     where claimed_user_id = p_child_id;
    delete from public.signup_requests where user_id = p_child_id;
    delete from public.onboarding_answers where user_id = p_child_id;
    perform internal.erase_pending_member(p_child_id);
  end if;
  return pg_catalog.jsonb_build_object('childId', p_child_id, 'parentId', v_parent, 'decision', p_decision);
end $$;

-- Links an existing parent account to another child (siblings sharing a parent address). An active child is
-- linked now; a pending one is bound to the parent's address so that the review finds the parent.
create function public.parent_link_add(p_parent_id uuid, p_child_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  par public.members%rowtype;
  c public.members%rowtype;
  v_linked boolean := false;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('account.verify') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'parent.linked');
  select * into par from public.members x where x.user_id = p_parent_id for update;
  select * into c from public.members x where x.user_id = p_child_id for update;
  if par.user_id is null or c.user_id is null or par.member_type <> 'parent' or c.member_type = 'parent'
     or par.status not in ('pending', 'active') or c.status not in ('pending', 'active')
     or not app.can_obj('account.verify', c.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not app.can_obj('account.verify', par.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if internal.child_age(p_child_id) >= app.limit('ADULT_AGE') then
    perform internal.raise_conflict('peopleDb.errors.childNotMinor');
  end if;
  if not v_replay then
    if c.status = 'active' then
      perform internal.link_parent_child(p_parent_id, p_child_id, 'minor_claim', v_uid);
      v_linked := true;
    else
      update public.person_records
         set parent_email = (select mp.email from public.member_private mp where mp.user_id = p_parent_id), minor_review_note = null
       where claimed_user_id = p_child_id;
    end if;
    perform internal.audit_append('parent.linked', 'member', p_child_id::text, c.chapter_id, p_parent_id,
      'peopleDb.audit.parentLinked', '{}', pg_catalog.jsonb_build_object('linked', v_linked), null, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('parentId', p_parent_id, 'childId', p_child_id, 'linked', v_linked);
end $$;

-- A signed-in parent (pending or active) of a linked or invited child under PARENT_CONSENT_AGE records the three
-- consents of the child: one batch, the current versions, given_by_user_id the parent.
create function public.parent_consent_give(p_child_id uuid, p_request_id uuid default null) returns jsonb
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
     or not (internal.minor_parent_of(p_child_id) = v_uid
             or exists (select 1 from public.parent_child_links l where l.parent_id = v_uid and l.child_id = p_child_id and l.ended_at is null)) then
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

revoke all on function internal.minor_parent_of(uuid), internal.child_age(uuid), internal.parent_consent_exists(uuid)
  from public, anon, authenticated;
revoke all on function public.minor_review_list(), public.minor_review_decide(uuid, text, text, uuid),
  public.parent_link_add(uuid, uuid, uuid), public.parent_consent_give(uuid, uuid) from public, anon;
grant execute on function public.minor_review_list(), public.minor_review_decide(uuid, text, text, uuid),
  public.parent_link_add(uuid, uuid, uuid), public.parent_consent_give(uuid, uuid) to authenticated;
