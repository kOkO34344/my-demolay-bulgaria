-- A parent whose account waits for approval may sign in to a restricted session when a child under
-- PARENT_CONSENT_AGE is waiting for that parent's consent (M2d.8: the consent is the parent's, and the
-- child's item cannot become ready without it). The parent screen is the only use of that session.
--
-- What changes: the access-token hook lets `pending` through for exactly that parent. What does not change:
-- RLS and every can() check still require an active member (app.is_active(), effective_grants_for), so a
-- pending session reads no table and holds no permission; the only calls it can use are the self-scoped
-- RPCs that already accept a pending parent (get_me, my_subject, my_parent_children, parent_consent_give).

-- True for a pending parent with at least one pending child under PARENT_CONSENT_AGE who is linked to them,
-- by an open link or because the child's claim names this parent (the same two ways my_parent_children and
-- parent_consent_give use). Not callable by API roles.
create function internal.pending_parent_awaiting_consent(p_uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.members p
      join public.members c on c.member_type <> 'parent' and c.status = 'pending'
     where p.user_id = p_uid and p.member_type = 'parent' and p.status = 'pending'
       and internal.child_age(c.user_id) < app.limit('PARENT_CONSENT_AGE')
       and (exists (select 1 from public.parent_child_links l where l.parent_id = p.user_id and l.child_id = c.user_id and l.ended_at is null)
            or internal.minor_parent_of(c.user_id) = p.user_id))
$$;
revoke all on function internal.pending_parent_awaiting_consent(uuid) from public, anon, authenticated;

create or replace function public.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := internal.try_uuid(event ->> 'user_id');
  v_status text;
  v_type text;
  v_claims jsonb := coalesce(event -> 'claims', '{}'::jsonb);
begin
  select m.status, m.member_type into v_status, v_type from public.members m where m.user_id = v_uid;
  if v_status is null then
    return pg_catalog.jsonb_build_object('error', pg_catalog.jsonb_build_object('http_code', 403, 'message', 'account_missing'));
  end if;
  if v_status <> 'active' and not (v_status = 'pending' and internal.pending_parent_awaiting_consent(v_uid)) then
    return pg_catalog.jsonb_build_object('error', pg_catalog.jsonb_build_object('http_code', 403, 'message', 'account_' || v_status));
  end if;
  -- UI-only hints; RLS and RPCs never read them.
  v_claims := v_claims || pg_catalog.jsonb_build_object('app_status', v_status, 'app_member_type', v_type);
  return pg_catalog.jsonb_set(event, '{claims}', v_claims);
end $$;
