-- Review fixes for M2d (people-db): the minor gate.
--
-- 1. verification_decide approved any pending member through the ordinary queue, including a self-signup member under
--    ADULT_AGE with no linked parent and, under PARENT_CONSENT_AGE, no parental consent. Approving a pending member
--    that is not a parent and is under ADULT_AGE now raises PT409 peopleDb.errors.minorNeedsReview and changes
--    nothing: such a member is approved only through minor_review_decide, which activates the child and the parent
--    together. Rejecting stays allowed. A member with no known age is not gated here (activate_pending still applies
--    its own age rules). The rest of the body is the 20260101500050 one.
-- 2. minor_review_decide compared the pending parent's typed child DeM ID with the child's claimed DeM ID
--    (parentChildMismatch). When an open parent_child_links row of source 'admin' or 'minor_claim' joins the two, the
--    administrator's link is the trust step and the comparison is skipped. The rest of the body is the 20260101930090 one.
-- 3. internal.activate_pending resolved the child of a pending parent only by the DeM ID the parent typed, so the
--    parent of point 2 would still fail with signup.errors.childNotFound. It now falls back, when no active member holds
--    the typed ID, to the child of an open 'admin' or 'minor_claim' link. A typed ID that matches keeps its priority.
--    The rest of the body is the 20260101500030 one.


create or replace function internal.activate_pending(p_uid uuid, p_actor uuid, p_via text, p_request_id uuid default null) returns void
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
      -- The typed DeM ID is unverified. When an administrator linked this parent to an active child (an open link of
      -- source 'admin' or 'minor_claim'), that link is the trust step and names the child.
      select c.* into v_child
        from public.parent_child_links l
        join public.members c on c.user_id = l.child_id
       where l.parent_id = p_uid and l.ended_at is null and l.source in ('admin', 'minor_claim')
         and c.member_type <> 'parent' and c.status = 'active' and c.user_id <> p_uid
       order by l.created_at, l.id limit 1;
    end if;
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

create or replace function public.verification_decide(p_user_id uuid, p_decision text, p_reason text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_action text;
  v_replay boolean;
  m public.members%rowtype;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_name jsonb;
begin
  -- 0 identity
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  -- 1 input
  if p_decision is null or p_decision not in ('approve', 'reject') then
    perform internal.accounts_invalid('dbCore.errors.invalidInput', 'decision');
  end if;
  v_action := case p_decision when 'approve' then 'account.approved' else 'account.rejected' end;
  v_replay := internal.audit_replay(v_uid, p_request_id, v_action);
  if p_decision = 'reject' and not v_replay then
    if pg_catalog.char_length(v_reason) < app.limit('MIN_REASON_LENGTH') then
      perform internal.raise_validation('validation.tooShort', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', app.limit('MIN_REASON_LENGTH'))));
    end if;
    if pg_catalog.char_length(v_reason) > 500 then
      perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', 500)));
    end if;
  end if;
  -- 3 authorize (before loading: a caller without the permission learns nothing)
  if not app.can_anywhere('account.verify') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  -- 2 load and lock
  select * into m from public.members where user_id = p_user_id for update;
  if not found then
    if v_replay and p_decision = 'reject' then
      -- the applicant was erased by the first call; nothing to rebuild but the ids
      return pg_catalog.jsonb_build_object('userId', p_user_id, 'decision', p_decision, 'displayName', null);
    end if;
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if m.user_id = v_uid then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'self_action');
  end if;
  v_name := internal.loc(m.display_name_en, m.display_name_bg);
  if v_replay then
    if not app.can_obj('account.verify', m.chapter_id) then
      perform internal.raise_not_found('dbCore.errors.notFound');
    end if;
    return pg_catalog.jsonb_build_object('userId', p_user_id, 'decision', p_decision, 'displayName', v_name);
  end if;
  if m.status <> 'pending' or not exists (select 1 from public.signup_requests sr where sr.user_id = m.user_id)
     or not app.can_obj('account.verify', m.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;

  if p_decision = 'approve' then
    -- a pending member under ADULT_AGE who is not a parent is approved with their parent, by minor_review_decide
    -- (a linked parent; under PARENT_CONSENT_AGE also the parent's consent). An unknown age is not gated here.
    if m.member_type <> 'parent' and internal.child_age(p_user_id) < app.limit('ADULT_AGE') then
      perform internal.raise_conflict('peopleDb.errors.minorNeedsReview');
    end if;
    perform internal.activate_pending(p_user_id, v_uid, 'verification', p_request_id);
  else
    -- The audit row comes first and holds no name, e-mail or birth date; it satisfies the guards of
    -- members, member_private and member_consents (subject = the applicant).
    perform internal.audit_append('account.rejected', 'member', p_user_id::text, m.chapter_id, p_user_id,
      'accounts.audit.rejected', pg_catalog.jsonb_build_object('memberType', m.member_type, 'reason', v_reason),
      pg_catalog.jsonb_build_object('memberType', m.member_type, 'chapterId', m.chapter_id, 'reason', v_reason, 'verifier', v_uid),
      v_uid, false, p_request_id);
    delete from public.signup_requests where user_id = p_user_id;
    delete from public.onboarding_answers where user_id = p_user_id;
    perform internal.erase_pending_member(p_user_id);
  end if;
  return pg_catalog.jsonb_build_object('userId', p_user_id, 'decision', p_decision, 'displayName', v_name);
end $$;

create or replace function public.minor_review_decide(p_child_id uuid, p_decision text, p_reason text, p_request_id uuid default null) returns jsonb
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
    if par.status = 'pending'
       and not exists (
         select 1 from public.signup_requests pr, public.signup_requests cr
          where pr.user_id = par.user_id and cr.user_id = p_child_id and pg_catalog.upper(pr.child_dem_id) = pg_catalog.upper(cr.claimed_dem_id))
       and not exists (
         select 1 from public.parent_child_links l
          where l.parent_id = par.user_id and l.child_id = p_child_id and l.ended_at is null and l.source in ('admin', 'minor_claim')) then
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
      'peopleDb.audit.minorRejected', '{}', pg_catalog.jsonb_build_object('decision', 'reject'), null, false, p_request_id);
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

revoke all on function public.verification_decide(uuid, text, text, uuid), public.minor_review_decide(uuid, text, text, uuid) from public, anon;
grant execute on function public.verification_decide(uuid, text, text, uuid), public.minor_review_decide(uuid, text, text, uuid) to authenticated;
