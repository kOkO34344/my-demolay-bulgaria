-- M2i.2: signup_start takes the three consent boxes one by one. Privacy and terms are required; the photo box is optional and
-- never pre-ticked (a declined photo box writes no row: signup_finalize and person_claim_apply write only the ticked kinds, and
-- "no granted row" is the same as "not given"). Only the consent loop differs from the body of 20260101930080; the rest is copied as is.
create or replace function public.signup_start(p jsonb, p_ip text, p_email_code_hash bytea, p_phone_code_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.invitations%rowtype;
  v_token text := pg_catalog.btrim(coalesce(p ->> 'invitationToken', ''));
  v_type text;
  v_first text;
  v_last text;
  v_birth date;
  v_chapter uuid;
  v_dem text;
  v_child text;
  v_email text;
  v_phone text;
  v_password text;
  v_lang text := case when p ->> 'language' in ('bg', 'en') then p ->> 'language' else 'bg' end;
  v_problem jsonb;
  v_kind text;
  v_current text;
  v_versions jsonb := '{}'::jsonb;
  v_id uuid;
  v_expires timestamptz := internal.now() + interval '30 minutes';
  v_person public.person_records%rowtype;
  v_parent text;
  v_age int;
begin
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' or p_email_code_hash is null or p_phone_code_hash is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p"}');
  end if;

  v_type := p ->> 'memberType';
  v_first := pg_catalog.btrim(coalesce(p ->> 'firstName', ''));
  v_last := pg_catalog.btrim(coalesce(p ->> 'lastName', ''));
  v_birth := internal.try_date(p ->> 'birthDate');
  v_chapter := internal.try_uuid(p ->> 'chapterId');
  v_dem := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p ->> 'demId', ''))), '');
  v_child := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p ->> 'childDemId', ''))), '');
  v_email := pg_catalog.lower(pg_catalog.btrim(coalesce(p ->> 'email', '')));
  v_phone := pg_catalog.btrim(coalesce(p ->> 'phone', ''));
  v_password := coalesce(p ->> 'password', '');

  -- Invitation: the row, not the form, decides e-mail, member type and chapter (bug 1); a
  -- pre-approved row also decides the DeM IDs. An unknown, used, revoked or lapsed token is invalidLink.
  if v_token <> '' then
    select * into v_inv from public.invitations i
     where i.token_hash = internal.invitation_token_hash(v_token) and i.status = 'pending' and i.expires_at > internal.now();
    if not found then
      perform internal.accounts_invalid('invitations.errors.invalidLink', 'invitationToken');
    end if;
    v_type := v_inv.member_type;
    v_email := pg_catalog.lower(v_inv.email::text);
    v_chapter := v_inv.chapter_id;
    if v_inv.pre_approved then
      v_dem := pg_catalog.upper(v_inv.dem_id);
      v_child := pg_catalog.upper(v_inv.child_dem_id);
    end if;
    -- A claim is bound to one person: the record, not the form, decides member type, chapter, names and DeM ID;
    -- the birth date comes from the record when present and from the form otherwise. A parent invited by a
    -- minor's claim is bound to that child.
    if v_inv.kind = 'claim' then
      select * into v_person from public.person_records x where x.id = v_inv.person_id for update;
      if not found or internal.person_claim_state(v_person) in ('claimed', 'minor_waiting') then
        perform internal.accounts_invalid('invitations.errors.invalidLink', 'invitationToken');
      end if;
      if v_person.dem_id is null then
        perform internal.accounts_invalid('peopleDb.errors.demIdMissing', 'demId');
      end if;
      v_type := v_person.member_type;
      v_chapter := v_person.chapter_id;
      v_first := pg_catalog.btrim(v_person.first_name_en);
      v_last := pg_catalog.btrim(v_person.last_name_en);
      v_dem := pg_catalog.upper(v_person.dem_id);
      v_child := null;
      v_birth := coalesce(internal.person_birth_date(v_person), v_birth);
    elsif v_inv.kind = 'minor_claim' then
      v_type := 'parent';
      v_child := pg_catalog.upper(v_inv.child_dem_id);
      v_dem := null;
    end if;
  end if;

  if v_type is null or v_type not in ('active', 'senior', 'advisor', 'parent') then
    perform internal.accounts_invalid('validation.selectOption', 'memberType');
  end if;
  if v_first = '' or v_last = '' then
    perform internal.accounts_invalid('validation.required', case when v_first = '' then 'firstName' else 'lastName' end);
  end if;
  if pg_catalog.char_length(v_first) > 60 or pg_catalog.char_length(v_last) > 60 then
    perform internal.accounts_invalid('validation.tooLong', case when pg_catalog.char_length(v_first) > 60 then 'firstName' else 'lastName' end);
  end if;
  if v_birth is null then
    perform internal.accounts_invalid('validation.invalidDate', 'birthDate');
  end if;
  v_problem := internal.accounts_age_problem(v_type, v_birth);
  if v_problem is not null and (v_problem ->> 'blocking')::boolean then
    perform internal.accounts_invalid(v_problem ->> 'key', 'birthDate');
  end if;
  if v_inv.kind = 'claim' then
    -- under 18 on the Sofia date: a parent's address is required; the claim of a minor is never pre-approved
    v_age := internal.age_on(v_birth, internal.sofia_date());
    if v_age < app.limit('ADULT_AGE') then
      v_parent := pg_catalog.lower(pg_catalog.btrim(coalesce(p ->> 'parentEmail', '')));
      if v_parent !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or pg_catalog.char_length(v_parent) > 254 or v_parent = v_email then
        perform internal.accounts_invalid('peopleDb.errors.parentEmailRequired', 'parentEmail');
      end if;
      if v_inv.pre_approved then
        update public.invitations set pre_approved = false where id = v_inv.id;
      end if;
    end if;
  end if;
  if v_chapter is null or not exists (select 1 from public.chapters c where c.id = v_chapter and c.status = 'active' and not c.is_fictional) then
    perform internal.accounts_invalid('validation.selectOption', 'chapterId');
  end if;
  if v_type = 'parent' then
    if v_child is null then
      perform internal.accounts_invalid('signup.errors.childDemIdRequired', 'childDemId');
    elsif not internal.valid_dem_id(v_child) then
      perform internal.accounts_invalid('signup.errors.demIdFormat', 'childDemId');
    end if;
    v_dem := null;
  else
    if v_dem is null then
      perform internal.accounts_invalid('signup.errors.demIdRequired', 'demId');
    elsif not internal.valid_dem_id(v_dem) then
      perform internal.accounts_invalid('signup.errors.demIdFormat', 'demId');
    end if;
    v_child := null;
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or pg_catalog.char_length(v_email) > 254 then
    perform internal.accounts_invalid('validation.invalidEmail', 'email');
  end if;
  if v_phone !~ '^\+[1-9][0-9]{7,14}$' then
    perform internal.accounts_invalid('messages.validation.phoneFormat', 'phone');
  end if;
  if pg_catalog.char_length(v_password) < 10 or pg_catalog.char_length(v_password) > 128
     or v_password !~ '[a-z]' or v_password !~ '[A-Z]' or v_password !~ '[0-9]' or v_password !~ '[^A-Za-z0-9]' then
    perform internal.accounts_invalid('validation.passwordTooWeak', 'password');
  end if;

  -- Consents: privacy and terms are required, photo is optional; a ticked box must carry the current version.
  foreach v_kind in array array['privacy', 'terms', 'photo'] loop
    select d.version into v_current from public.consent_documents d where d.kind = v_kind and d.is_current;
    if coalesce(p #>> array['consents', v_kind], 'false') = 'true' then
      if v_current is distinct from (p #>> array['consentVersions', v_kind]) then
        perform internal.accounts_invalid('signup.errors.consentRequired', 'consents.' || v_kind);
      end if;
      v_versions := v_versions || pg_catalog.jsonb_build_object(v_kind, v_current);
    elsif v_kind <> 'photo' then
      perform internal.accounts_invalid('signup.errors.consentRequired', 'consents.' || v_kind);
    end if;
  end loop;

  -- Rate limit: 6 starts per hour per e-mail, phone and address (literal private to this function).
  perform internal.rate_limit_hit('email', v_email, 6);
  perform internal.rate_limit_hit('phone', v_phone, 6);
  if p_ip is not null and pg_catalog.btrim(p_ip) <> '' then
    perform internal.rate_limit_hit('ip', p_ip, 6);
  end if;

  insert into public.signup_drafts (member_type, first_name, last_name, birth_date, chapter_id, dem_id, child_dem_id, email, phone,
                                    password_hash, invitation_id, consents, email_code_hash, phone_code_hash, expires_at, last_sent_at, language, parent_email)
  values (v_type, v_first, v_last, v_birth, v_chapter, v_dem, v_child, v_email, v_phone,
          extensions.crypt(v_password, extensions.gen_salt('bf', 8)), v_inv.id, v_versions,
          p_email_code_hash, p_phone_code_hash, v_expires, internal.now(), v_lang, v_parent)
  returning id into v_id;
  return pg_catalog.jsonb_build_object('signupId', v_id, 'expiresAt', internal.iso(v_expires));
end $$;
