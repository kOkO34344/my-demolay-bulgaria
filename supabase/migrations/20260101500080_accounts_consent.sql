-- consent_set: the member toggles the photo consent. Privacy and terms are mandatory at signup and
-- cannot be withdrawn here (PT422). member_consents is append-only evidence: every call inserts a row
-- (granted true or false, with the current document version) and writes exactly one audit row.

create function public.consent_set(p_kind text, p_accepted boolean, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_chapter uuid;
  v_version text;
  c public.member_consents%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_kind is null or p_kind not in ('privacy', 'terms', 'photo') or p_accepted is null then
    perform internal.accounts_invalid('dbCore.errors.invalidInput', 'kind');
  end if;
  if p_kind <> 'photo' then
    perform internal.accounts_invalid('signup.errors.consentRequired', 'kind');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'member.consent_changed');
  select m.chapter_id into v_chapter from public.members m where m.user_id = v_uid;
  if not v_replay then
    select d.version into v_version from public.consent_documents d where d.kind = p_kind and d.is_current;
    insert into public.member_consents (user_id, kind, version, granted) values (v_uid, p_kind, v_version, p_accepted)
    returning * into c;
    perform internal.audit_append('member.consent_changed', 'member', v_uid::text, v_chapter, v_uid,
      'accounts.audit.consentChanged', pg_catalog.jsonb_build_object('kind', p_kind, 'accepted', p_accepted),
      pg_catalog.jsonb_build_object('kind', p_kind, 'accepted', p_accepted, 'version', v_version), null, false, p_request_id);
  end if;
  if v_replay then
    select * into c from public.member_consents mc where mc.user_id = v_uid and mc.kind = p_kind
     order by mc.accepted_at desc, mc.created_at desc, mc.id limit 1;
  end if;
  return pg_catalog.jsonb_build_object('kind', c.kind, 'accepted', c.granted, 'version', c.version, 'acceptedAt', internal.iso(c.accepted_at));
end $$;

revoke all on function public.consent_set(text, boolean, uuid) from public, anon;
grant execute on function public.consent_set(text, boolean, uuid) to authenticated;
