-- M2i.2: a linked parent records the current required consents (and the photo choice if sent) for a child under PARENT_CONSENT_AGE
-- when a version changed. A new function: parent_consent_give skips a child who already has rows and stays as it is.
create function public.parent_consent_renew(p_child_id uuid, p_request_id uuid default null, p_photo boolean default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  c public.members%rowtype;
  v_status jsonb;
  v_batch uuid := pg_catalog.gen_random_uuid();
  v_kind text;
  v_ver text;
  v_kinds text[] := '{}';
  v_versions jsonb := '{}'::jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.member_type = 'parent' and m.status in ('pending', 'active')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'member.consents_reaccepted');
  select * into c from public.members x where x.user_id = p_child_id for update;
  if not found or c.member_type = 'parent' or c.status not in ('pending', 'active')
     or not internal.parent_may_act_for(v_uid, p_child_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return pg_catalog.jsonb_build_object('childId', p_child_id, 'status', internal.consent_status_for(p_child_id));
  end if;
  if internal.child_age(p_child_id) >= app.limit('PARENT_CONSENT_AGE') then
    perform internal.raise_conflict('peopleDb.errors.childGivesOwnConsent');
  end if;
  v_status := internal.consent_status_for(p_child_id);
  if pg_catalog.jsonb_array_length(v_status -> 'stale') = 0 then
    perform internal.raise_conflict('legalDb.errors.nothingToRenew');
  end if;

  for v_kind in select pg_catalog.jsonb_array_elements_text(v_status -> 'stale') loop
    v_ver := v_status -> 'current' ->> v_kind;
    insert into public.member_consents (user_id, kind, version, granted, batch_id, given_by_user_id)
    values (p_child_id, v_kind, v_ver, true, v_batch, v_uid);
    v_kinds := v_kinds || v_kind::text;
    v_versions := v_versions || pg_catalog.jsonb_build_object(v_kind, v_ver);
  end loop;
  if p_photo is not null then
    v_ver := v_status -> 'current' ->> 'photo';
    insert into public.member_consents (user_id, kind, version, granted, batch_id, given_by_user_id)
    values (p_child_id, 'photo', v_ver, p_photo, v_batch, v_uid);
    v_kinds := v_kinds || 'photo'::text;
    v_versions := v_versions || pg_catalog.jsonb_build_object('photo', v_ver);
  end if;
  perform internal.audit_append('member.consents_reaccepted', 'member', p_child_id::text, c.chapter_id, p_child_id,
    'messages.audit.consentsReaccepted', '{}',
    pg_catalog.jsonb_build_object('kinds', v_kinds, 'versions', v_versions, 'childId', p_child_id), null, false, p_request_id);
  return pg_catalog.jsonb_build_object('childId', p_child_id, 'status', internal.consent_status_for(p_child_id));
end $$;
