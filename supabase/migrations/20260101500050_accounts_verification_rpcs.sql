-- Verification RPCs: the queue of pending accounts and the decision. verification_list is the only
-- staff path to a pending applicant's private data and it is audited (member.private_viewed, once per
-- call). Approving goes through internal.activate_pending (the only activation path); rejecting
-- erases the applicant through the foundation's internal.erase_pending_member after the audit row.

-- One queue row. The child check never reveals name, chapter or any detail of a child outside the
-- verifier's scope (account.verify over the child's chapter): only {found:true, inVerifierScope:false}.
create function internal.verification_row_json(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  m public.members%rowtype;
  mp public.member_private%rowtype;
  r public.signup_requests%rowtype;
  v_child public.members%rowtype;
  v_child_found boolean := false;
  v_in_scope boolean := false;
  v_child_json jsonb := null;
  v_problem jsonb;
begin
  select * into m from public.members where user_id = p_user;
  select * into mp from public.member_private where user_id = p_user;
  select * into r from public.signup_requests where user_id = p_user;
  v_problem := internal.accounts_age_problem(m.member_type, mp.birth_date);

  if m.member_type = 'parent' then
    select c.* into v_child from public.members c
     where upper(c.dem_id) = upper(r.child_dem_id) and c.member_type <> 'parent' and c.status = 'active' and c.user_id <> p_user;
    v_child_found := found;
    if v_child_found then
      v_in_scope := app.can_obj('account.verify', v_child.chapter_id);
    end if;
    v_child_json := pg_catalog.jsonb_build_object('found', v_child_found, 'inVerifierScope', v_in_scope)
      || case when v_in_scope then (internal.person_ref(v_child.user_id)) || pg_catalog.jsonb_build_object('chapterId', v_child.chapter_id)
              else '{}'::jsonb end;
  end if;

  return pg_catalog.jsonb_build_object(
    'userId', m.user_id,
    'displayName', internal.loc(m.display_name_en, m.display_name_bg),
    'memberType', m.member_type,
    'chapterId', m.chapter_id,
    'email', mp.email,
    'phone', mp.phone,
    'birthDate', mp.birth_date,
    'consents', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', c.kind, 'version', c.version, 'acceptedAt', internal.iso(c.accepted_at)) order by c.kind)
        from (select distinct on (kind) * from public.member_consents where user_id = p_user order by kind, accepted_at desc, created_at desc) c
       where c.granted), '[]'::jsonb),
    'claimedDemId', r.claimed_dem_id,
    'childDemId', r.child_dem_id,
    'submittedAt', internal.iso(r.submitted_at),
    'emailVerifiedAt', internal.iso(r.email_verified_at),
    'phoneVerifiedAt', internal.iso(r.phone_verified_at),
    'invitedBy', case when r.invited_by is null then null else internal.person_ref(r.invited_by) end,
    'checks', pg_catalog.jsonb_build_object(
      'age', internal.age_on(mp.birth_date, internal.today()),
      'ageProblem', v_problem ->> 'key',
      'demIdHolder', (select internal.person_ref(o.user_id) from public.members o
                       where r.claimed_dem_id is not null and upper(o.dem_id) = upper(r.claimed_dem_id) and o.user_id <> p_user limit 1),
      'child', v_child_json));
end $$;

create function public.verification_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_rows jsonb;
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
  select coalesce(pg_catalog.jsonb_agg(x.j order by x.submitted_at, x.user_id), '[]'::jsonb) into v_rows
    from (select internal.verification_row_json(sr.user_id) as j, sr.submitted_at, sr.user_id
            from public.signup_requests sr
            join public.members m on m.user_id = sr.user_id and m.status = 'pending'
           where sr.user_id <> v_uid and app.can_obj('account.verify', sr.chapter_id)
           order by sr.submitted_at, sr.user_id limit 100) x;
  perform internal.audit_append('member.private_viewed', 'verification', null, null, null,
    'dbCore.audit.privateViewed', '{}',
    pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('email', 'phone', 'birthDate'),
                                  'count', pg_catalog.jsonb_array_length(v_rows)));
  return v_rows;
end $$;

-- ---------------------------------------------------------------------------------------------
create function public.verification_decide(p_user_id uuid, p_decision text, p_reason text, p_request_id uuid default null) returns jsonb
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

revoke all on function internal.verification_row_json(uuid) from public, anon, authenticated;
revoke all on function public.verification_list(), public.verification_decide(uuid, text, text, uuid) from public, anon;
grant execute on function public.verification_list(), public.verification_decide(uuid, text, text, uuid) to authenticated;
