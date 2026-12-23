-- M2i.2: what a person has accepted against the current legal versions, and accepting the current versions again.
-- The gate is in the app (M2i.4); the database does not lock a stale account.

-- The status of one person. Ids and version strings only; for a child under PARENT_CONSENT_AGE there is a boolean, never a birth date.
create function internal.consent_status_for(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cur jsonb;
  v_acc jsonb;
  v_stale jsonb;
  v_photo_changed boolean;
  v_under boolean;
begin
  select pg_catalog.jsonb_build_object(
           'privacy', (select d.version from public.consent_documents d where d.kind = 'privacy' and d.is_current),
           'terms', (select d.version from public.consent_documents d where d.kind = 'terms' and d.is_current),
           'photo', (select d.version from public.consent_documents d where d.kind = 'photo' and d.is_current))
    into v_cur;
  -- the version of the latest granted row per kind (null if none)
  select pg_catalog.jsonb_build_object(
           'privacy', (select c.version from public.member_consents c where c.user_id = p_uid and c.kind = 'privacy' and c.granted
                        order by c.accepted_at desc, c.created_at desc, c.id limit 1),
           'terms', (select c.version from public.member_consents c where c.user_id = p_uid and c.kind = 'terms' and c.granted
                      order by c.accepted_at desc, c.created_at desc, c.id limit 1),
           'photo', (select c.version from public.member_consents c where c.user_id = p_uid and c.kind = 'photo' and c.granted
                      order by c.accepted_at desc, c.created_at desc, c.id limit 1))
    into v_acc;
  -- only the required kinds can be stale
  select coalesce(pg_catalog.jsonb_agg(k.kind order by k.ord), '[]'::jsonb) into v_stale
    from (values ('privacy', 1), ('terms', 2)) as k(kind, ord)
   where (v_acc ->> k.kind) is distinct from (v_cur ->> k.kind);
  -- photo asks again but never blocks: the latest photo row is a grant of an older version
  select coalesce((select c.granted and c.version is distinct from (v_cur ->> 'photo')
                     from public.member_consents c where c.user_id = p_uid and c.kind = 'photo'
                    order by c.accepted_at desc, c.created_at desc, c.id limit 1), false) into v_photo_changed;
  v_under := coalesce(internal.child_age(p_uid) < app.limit('PARENT_CONSENT_AGE'), false);
  return pg_catalog.jsonb_build_object('current', v_cur, 'accepted', v_acc, 'stale', v_stale,
    'photoChanged', v_photo_changed, 'needsParent', v_under and pg_catalog.jsonb_array_length(v_stale) > 0);
end $$;

create function public.consent_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return internal.consent_status_for(v_uid);
end $$;

-- The caller accepts the current version of every stale required kind (all of them must be listed) and may record the photo choice.
create function public.consent_accept_current(p_kinds text[], p_photo boolean default null, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  m public.members%rowtype;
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
  select * into m from public.members x where x.user_id = v_uid for update;
  if not found or m.status not in ('pending', 'active') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'member.consents_reaccepted');
  if v_replay then
    return internal.consent_status_for(v_uid);
  end if;
  if (p_kinds is null and p_photo is null)
     or exists (select 1 from pg_catalog.unnest(coalesce(p_kinds, '{}'::text[])) k where k is null or k not in ('privacy', 'terms')) then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('kinds', 'dbCore.errors.invalidInput'));
  end if;
  if internal.child_age(v_uid) < app.limit('PARENT_CONSENT_AGE') then
    perform internal.raise_conflict('legalDb.errors.parentMustAccept');
  end if;

  v_status := internal.consent_status_for(v_uid);
  -- every stale required kind must be listed
  if exists (select 1 from pg_catalog.jsonb_array_elements_text(v_status -> 'stale') s
              where s <> all (coalesce(p_kinds, '{}'::text[]))) then
    perform internal.raise_validation('legalDb.errors.allRequired', pg_catalog.jsonb_build_object('kinds', 'legalDb.errors.allRequired'));
  end if;

  for v_kind in select pg_catalog.jsonb_array_elements_text(v_status -> 'stale') loop
    v_ver := v_status -> 'current' ->> v_kind;
    insert into public.member_consents (user_id, kind, version, granted, batch_id) values (v_uid, v_kind, v_ver, true, v_batch);
    v_kinds := v_kinds || v_kind::text;
    v_versions := v_versions || pg_catalog.jsonb_build_object(v_kind, v_ver);
  end loop;
  if p_photo is not null then
    v_ver := v_status -> 'current' ->> 'photo';
    insert into public.member_consents (user_id, kind, version, granted, batch_id) values (v_uid, 'photo', v_ver, p_photo, v_batch);
    v_kinds := v_kinds || 'photo'::text;
    v_versions := v_versions || pg_catalog.jsonb_build_object('photo', v_ver);
  end if;

  if pg_catalog.cardinality(v_kinds) > 0 then
    perform internal.audit_append('member.consents_reaccepted', 'member', v_uid::text, m.chapter_id, v_uid,
      'messages.audit.consentsReaccepted', '{}', pg_catalog.jsonb_build_object('kinds', v_kinds, 'versions', v_versions),
      null, false, p_request_id);
  end if;
  return internal.consent_status_for(v_uid);
end $$;
