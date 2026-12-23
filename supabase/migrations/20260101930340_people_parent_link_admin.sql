-- Review fix for M2d (people-db): an administrator can establish trust for a pending child that has no person record.
--
-- parent_link_add on a PENDING child only wrote person_records.parent_email where claimed_user_id = the child. A child
-- who signed up without an invitation has no person record, so the call changed nothing: the pending parent stayed
-- untrusted (20260101930330) and could never reach the consent screen of a child under PARENT_CONSENT_AGE.
-- For such a child the administrator's link is now stored as an open parent_child_links row, source 'admin', which
-- internal.minor_parent_trusted_of reads as rank 2. The claimed-child and active-child behaviour is unchanged.
-- minor_review_decide later calls internal.link_parent_child(..., 'minor_claim'), which does nothing when the open
-- (parent_id, child_id) link exists (unique index parent_child_links_open_key, on conflict do nothing): no duplicate,
-- and the row keeps its 'admin' source.

-- The guard of parent_child_links (20260101000050) takes a pending child only for an administrator's link. Every other
-- branch is unchanged: a link from the signup, verification or review paths still needs an active child.
create or replace function internal.parent_child_links_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_parent public.members%rowtype;
  v_child public.members%rowtype;
begin
  if tg_op = 'INSERT' then
    select * into v_parent from public.members m where m.user_id = new.parent_id;
    select * into v_child from public.members m where m.user_id = new.child_id;
    if v_parent.user_id is null or v_parent.member_type <> 'parent' or v_parent.status not in ('pending', 'active') then
      raise exception using errcode = 'PT422', message = 'dbCore.errors.invalidLink', detail = 'parent';
    end if;
    if v_child.user_id is null or v_child.member_type = 'parent'
       or not (v_child.status = 'active' or (v_child.status = 'pending' and new.source = 'admin')) then
      raise exception using errcode = 'PT422', message = 'dbCore.errors.invalidLink', detail = 'child';
    end if;
    new.child_chapter_id := v_child.chapter_id;
    return new;
  end if;
  -- UPDATE: only ended_at may change, once.
  if (new.id, new.parent_id, new.child_id, new.child_chapter_id, new.source, new.created_at, new.created_by)
     is distinct from (old.id, old.parent_id, old.child_id, old.child_chapter_id, old.source, old.created_at, old.created_by)
     or (old.ended_at is not null and new.ended_at is distinct from old.ended_at) then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  return new;
end $$;

create or replace function public.parent_link_add(p_parent_id uuid, p_child_id uuid, p_request_id uuid default null) returns jsonb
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
    elsif exists (select 1 from public.person_records pr where pr.claimed_user_id = p_child_id) then
      update public.person_records
         set parent_email = (select mp.email from public.member_private mp where mp.user_id = p_parent_id), minor_review_note = null
       where claimed_user_id = p_child_id;
    else
      -- a self-signup child has no person record: the administrator's link is the trust step
      perform internal.link_parent_child(p_parent_id, p_child_id, 'admin', v_uid);
      v_linked := true;
    end if;
    perform internal.audit_append('parent.linked', 'member', p_child_id::text, c.chapter_id, p_parent_id,
      'peopleDb.audit.parentLinked', '{}', pg_catalog.jsonb_build_object('linked', v_linked), null, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('parentId', p_parent_id, 'childId', p_child_id, 'linked', v_linked);
end $$;

revoke all on function public.parent_link_add(uuid, uuid, uuid) from public, anon;
grant execute on function public.parent_link_add(uuid, uuid, uuid) to authenticated;
