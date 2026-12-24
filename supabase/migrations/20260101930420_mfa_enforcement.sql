-- Two-step sign-in (TOTP) for high-privilege roles (band 93, DECISIONS 2026-12-23 "Security hardening after the audit").
--
-- WHO NEEDS A SECOND STEP (internal.mfa_required): an active member who
--   * holds an open role of sysadmin, exec_director, nat_rep, nat_mc, nat_sec, nat_coord or nat_treas (every national
--     role except the general advisor), or
--   * holds, by any source (role, special assignment), one of the permissions person.read, system.manage or
--     integration.manage.
-- The set is decided here, in one function (internal.mfa_required_roles and internal.mfa_required_permissions).
--
-- WHAT IT DOES: a session of such a user that is not at assurance level aal2 (the JWT claim `aal`, set by GoTrue once a
-- TOTP code was verified in the session) is treated as a plain member of its member type. The check is central:
-- internal.effective_grants_for (the one source of every app.can*, app.chapters_for, app.holds_* and internal.can_for
-- answer, hence of every RLS policy and RPC gate) drops the role and special-assignment grants of the CALLER while
-- the session is aal1. Grants computed for another user (audiences, notifications, orphan checks) are not touched, and
-- a call without a user session (service role, migrations, cron) is not touched. No per-function change and no change
-- to the access-token hook was needed.
--
-- ROLLOUT SWITCH: enforcement is on only when internal.settings has ('mfa_enforcement', 'on'); without the row it is
-- off (the way phone_verification works), so this migration cannot lock anybody out before the screens that
-- enrol and challenge are deployed. The owner turns it on after the app is live and the high-privilege accounts have
-- enrolled (docs/PRODUCTION-RUNBOOK.md "Two-step sign-in"):
--   insert into internal.settings (key, value) values ('mfa_enforcement', 'on')
--   on conflict (key) do update set value = excluded.value;
-- With the switch on, a required user who has no verified factor sees only the enrolment screen (the app) and has the
-- grants of a plain member (the database) until the factor is verified.
--
-- RECOVERY: public.mfa_reset lets a system administrator (aal2) remove another user's factors; the owner who lost
-- their own phone uses the service-role script of the runbook.

create function internal.mfa_enforced() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.value = 'on' from internal.settings s where s.key = 'mfa_enforcement'), false)
$$;

create function internal.mfa_required_roles() returns text[]
language sql immutable set search_path = '' as $$
  select array['sysadmin', 'exec_director', 'nat_rep', 'nat_mc', 'nat_sec', 'nat_coord', 'nat_treas']::text[]
$$;

create function internal.mfa_required_permissions() returns text[]
language sql immutable set search_path = '' as $$
  select array['person.read', 'system.manage', 'integration.manage']::text[]
$$;

-- The previous body of effective_grants_for, unchanged: every grant of an active member, whatever the session.
create function internal.effective_grants_raw(p_uid uuid, p_at timestamptz default internal.now())
returns table (permission text, scope_level text, chapter_ids uuid[], national_only boolean, linked boolean, source text, source_id uuid)
language sql stable security definer set search_path = '' as $$
  with m as (
    select user_id, member_type, chapter_id as home from public.members where user_id = p_uid and status = 'active'
  )
  select g.permission, r.level, r.chapter_ids, false, g.linked, 'member_type'::text, null::uuid
    from m
    join app.member_type_grants g using (member_type)
    cross join lateral internal.resolve_scope(g.scope_level, 'chapter', array[m.home], m.home) r
  union all
  select g.permission, r.level, r.chapter_ids, g.national_only, g.linked, 'role'::text, ra.id
    from m
    join public.role_assignments ra on ra.user_id = m.user_id and ra.ended_at is null
    join app.role_grants g on g.role = ra.role
    cross join lateral internal.resolve_scope(g.scope_level, ra.scope_level, ra.chapter_ids, m.home) r
  union all
  select sa.permission, sa.scope_level, sa.chapter_ids, false, false, 'special_assignment'::text, sa.id
    from m
    join public.special_assignments sa on sa.user_id = m.user_id
   where (sa.revoked_at is null or sa.revoked_at > p_at) and sa.starts_at <= p_at and p_at < sa.ends_at
$$;

-- Does this user need a second step? Reads the unfiltered grants (the filtered ones would hide the answer).
create function internal.mfa_required(p_uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_uid is not null and (
    exists (select 1 from public.role_assignments ra
             join public.members m on m.user_id = ra.user_id and m.status = 'active'
            where ra.user_id = p_uid and ra.ended_at is null and ra.role = any (internal.mfa_required_roles()))
    or exists (select 1 from internal.effective_grants_raw(p_uid, internal.now()) g
                where g.permission = any (internal.mfa_required_permissions())))
$$;

-- True when the CALLER's session must not use its role grants: enforcement is on, the user needs a second step and the
-- session is not aal2. A missing `aal` claim counts as aal1 (fail closed). Another user, or no user session: false.
create function internal.mfa_blocked(p_uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_uid is not null
     and p_uid is not distinct from (select auth.uid())
     and coalesce((select auth.jwt()) ->> 'aal', 'aal1') <> 'aal2'
     and internal.mfa_enforced()
     and internal.mfa_required(p_uid)
$$;

create or replace function internal.effective_grants_for(p_uid uuid, p_at timestamptz default internal.now())
returns table (permission text, scope_level text, chapter_ids uuid[], national_only boolean, linked boolean, source text, source_id uuid)
language sql stable security definer set search_path = '' as $$
  select g.permission, g.scope_level, g.chapter_ids, g.national_only, g.linked, g.source, g.source_id
    from internal.effective_grants_raw(p_uid, p_at) g
   where g.source = 'member_type' or not (select internal.mfa_blocked(p_uid))
$$;

revoke all on function internal.mfa_enforced(), internal.mfa_required_roles(), internal.mfa_required_permissions(),
  internal.effective_grants_raw(uuid, timestamptz), internal.mfa_required(uuid), internal.mfa_blocked(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- What the app asks after the password step: does this user need a second step, and has the factor been enrolled?
-- Works at aal1 (it is how the app knows which screen to show). Reads only the caller's own state.
-- ---------------------------------------------------------------------------------------------
create function public.mfa_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_enrolled boolean := false;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if pg_catalog.to_regclass('auth.mfa_factors') is not null then
    execute 'select exists (select 1 from auth.mfa_factors f where f.user_id = $1 and f.status = ''verified'')'
      into v_enrolled using v_uid;
  end if;
  return pg_catalog.jsonb_build_object(
    'required', internal.mfa_required(v_uid),
    'enforced', internal.mfa_enforced(),
    'enrolled', v_enrolled,
    'level', coalesce((select auth.jwt()) ->> 'aal', 'aal1'));
end $$;

revoke all on function public.mfa_status() from public, anon;
grant execute on function public.mfa_status() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Reset another user's factors (lost phone). Needs system.manage, which with enforcement on also means an aal2 session.
-- Removes every factor and ends the user's sessions, so the next sign-in starts clean and, for a required role, goes to
-- the enrolment screen. Audited. Never for oneself (an administrator who lost their own phone uses the runbook script).
-- ---------------------------------------------------------------------------------------------
insert into app.audit_actions (code) values ('mfa.reset') on conflict (code) do nothing;

create function public.mfa_reset(p_user_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.admin_caller();
  v_member public.members%rowtype;
  v_removed int := 0;
begin
  if not app.can_anywhere('system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p_reason is null or pg_catalog.char_length(pg_catalog.btrim(p_reason)) < 5 or pg_catalog.char_length(p_reason) > 500 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('reason', 'invalid'));
  end if;
  if p_user_id is null or p_user_id = v_uid then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('userId', 'invalid'));
  end if;
  select * into v_member from public.members m where m.user_id = p_user_id;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if pg_catalog.to_regclass('auth.mfa_factors') is not null then
    execute 'with d as (delete from auth.mfa_factors f where f.user_id = $1 returning 1) select count(*)::int from d'
      into v_removed using p_user_id;
  end if;
  perform internal.revoke_sessions(p_user_id);
  perform internal.audit_append('mfa.reset', 'member', p_user_id::text, v_member.chapter_id, p_user_id,
    'dbCore.audit.mfaReset', '{}',
    pg_catalog.jsonb_build_object('factorsRemoved', v_removed, 'reason', pg_catalog.btrim(p_reason)), null, false, null);
  return pg_catalog.jsonb_build_object('userId', p_user_id, 'factorsRemoved', v_removed);
end $$;

revoke all on function public.mfa_reset(uuid, text) from public, anon;
grant execute on function public.mfa_reset(uuid, text) to authenticated;
