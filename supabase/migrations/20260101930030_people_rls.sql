-- Policies and grants of the people registry (M2d.1).
--  * person_records, person_restricted, member_enrichment and rollout_waves have NO policy and no grant for
--    authenticated: forced RLS with no policy denies every direct read and write, so the definer RPCs of this band
--    are the only door (a column grant would also put the table into the 10_privileges SELECT allowlist, which
--    lists exactly the documented objects). The owner reads its own enrichment through enrichment_mine.
--  * Claim and minor-claim invitations belong to the registry, not to chapter staff: the staff policy of
--    invitations, invitation_list, invitation_revoke and invitation_resend now see kind = 'staff' only (so a
--    chapter secretary can neither read the address of a pre-loaded person nor rotate a claim token).
--    The three functions are copied from 20260101500060_accounts_invitations.sql and changed only by that filter.

drop policy invitations_select_staff on public.invitations;
create policy invitations_select_staff on public.invitations for select to authenticated
  using (kind = 'staff'
         and chapter_id = any ((select app.chapters_for('member.access.manage')) || (select app.chapters_for('account.verify'))));

-- The new columns are never granted (the select grant of invitations is column-level).
revoke all (kind, person_id, child_user_id) on public.invitations from public, anon, authenticated;
revoke all (parent_email) on public.signup_drafts from public, anon, authenticated;
revoke all (batch_id, given_by_user_id) on public.member_consents from public, anon, authenticated;

create or replace function public.invitation_list(p_query jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapters uuid[];
  v_status text := p_query ->> 'status';
  v_chapter uuid := internal.try_uuid(p_query ->> 'chapterId');
  v_limit int := least(greatest(coalesce(internal.try_int(p_query ->> 'limit'), 50), 1), 100);
  v_offset int := greatest(coalesce(internal.try_int(p_query ->> 'offset'), 0), 0);
  v_total int;
  v_items jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not (app.can_anywhere('member.access.manage') or app.can_anywhere('account.verify')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_status is not null and v_status not in ('pending', 'accepted', 'revoked', 'expired') then
    perform internal.accounts_invalid('dbCore.errors.invalidInput', 'status');
  end if;
  v_chapters := app.chapters_for('member.access.manage') || app.chapters_for('account.verify');

  select count(*)::int into v_total from public.invitations i
   where i.kind = 'staff' and i.chapter_id = any (v_chapters)
     and (v_chapter is null or i.chapter_id = v_chapter)
     and (v_status is null
          or (v_status = 'expired' and i.status = 'pending' and i.expires_at <= internal.now())
          or (v_status = 'pending' and i.status = 'pending' and i.expires_at > internal.now())
          or (v_status in ('accepted', 'revoked') and i.status = v_status));
  select coalesce(pg_catalog.jsonb_agg(x.j order by x.created_at desc, x.id), '[]'::jsonb) into v_items
    from (select internal.invitation_json(i) as j, i.created_at, i.id from public.invitations i
           where i.kind = 'staff' and i.chapter_id = any (v_chapters)
             and (v_chapter is null or i.chapter_id = v_chapter)
             and (v_status is null
                  or (v_status = 'expired' and i.status = 'pending' and i.expires_at <= internal.now())
                  or (v_status = 'pending' and i.status = 'pending' and i.expires_at > internal.now())
                  or (v_status in ('accepted', 'revoked') and i.status = v_status))
           order by i.created_at desc, i.id limit v_limit offset v_offset) x;
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total);
end $$;

create or replace function public.invitation_revoke(p_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_inv public.invitations%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not (app.can_anywhere('member.access.manage') or app.can_anywhere('account.verify')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'invitation.revoked');
  select * into v_inv from public.invitations i where i.id = p_id and i.kind = 'staff' for update;
  if not found or not internal.can_invite_in(v_inv.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.invitation_json(v_inv);
  end if;
  if v_inv.status <> 'pending' or v_inv.expires_at <= internal.now() then
    perform internal.raise_conflict('invitations.errors.notPending');
  end if;
  update public.invitations set status = 'revoked', revoked_at = internal.now() where id = p_id returning * into v_inv;
  perform internal.audit_append('invitation.revoked', 'invitation', p_id::text, v_inv.chapter_id, null,
    'accounts.audit.invitationRevoked', pg_catalog.jsonb_build_object('memberType', v_inv.member_type),
    pg_catalog.jsonb_build_object('memberType', v_inv.member_type, 'reason', 'revoked'), null, false, p_request_id);
  return internal.invitation_json(v_inv);
end $$;

create or replace function public.invitation_resend(p_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_inv public.invitations%rowtype;
  v_token text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not (app.can_anywhere('member.access.manage') or app.can_anywhere('account.verify')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'invitation.resent');
  select * into v_inv from public.invitations i where i.id = p_id and i.kind = 'staff' for update;
  if not found or not internal.can_invite_in(v_inv.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.invitation_json(v_inv) || pg_catalog.jsonb_build_object('token', null, 'link', null);
  end if;
  if v_inv.status <> 'pending' then
    perform internal.raise_conflict('invitations.errors.notPending');
  end if;
  v_token := internal.new_invitation_token();
  update public.invitations
     set token_hash = internal.invitation_token_hash(v_token), expires_at = internal.now() + interval '14 days'
   where id = p_id returning * into v_inv;
  perform internal.audit_append('invitation.resent', 'invitation', p_id::text, v_inv.chapter_id, null,
    'accounts.audit.invitationResent', pg_catalog.jsonb_build_object('memberType', v_inv.member_type),
    pg_catalog.jsonb_build_object('memberType', v_inv.member_type), null, false, p_request_id);
  return internal.invitation_json(v_inv) || pg_catalog.jsonb_build_object('token', v_token, 'link', '/invite/' || v_token);
end $$;


revoke all on function public.invitation_list(jsonb), public.invitation_revoke(uuid, uuid), public.invitation_resend(uuid, uuid)
  from public, anon;
grant execute on function public.invitation_list(jsonb), public.invitation_revoke(uuid, uuid), public.invitation_resend(uuid, uuid)
  to authenticated;
