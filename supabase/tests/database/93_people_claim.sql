-- People registry (M2d.1): the claim. A claim invitation is bound to one person, the preview leaks nothing, the record (not the
-- form) decides type, chapter, names and DeM ID, an adult with a pre-approved invitation is activated, a missing birth date is
-- required, a minor needs a parent address and stays pending, the single consent box, the parent invitation exists once per
-- parent address, a token cannot be reused and an under-14 claim writes no consent rows.
begin;
select plan(47);
select tests.set_now('2026-12-22 09:00:00+00');

create function pg_temp.err(q text, p text default 'service') returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || '|' || v_msg;
  end;
  perform tests.reset();
  return 'ok';
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.person(k text, birth date, over jsonb default '{}') returns uuid language plpgsql as $$
begin
  insert into public.person_records (id, import_key, first_name_en, last_name_en, first_name_bg, last_name_bg, member_type, chapter_id, source, dem_id, email, birth_date, rollout_wave, is_fictional)
  values (tests.uid(k), k, 'Claim', initcap(k), 'Клейм', 'Тест', coalesce(over ->> 'memberType', 'active'), 'c0a00000-0000-4000-8000-000000000001', 'manual',
          'CL-' || upper(left(k, 12)), k || '@example.org', birth, 2, true);
  return tests.uid(k);
end $$;
create function pg_temp.pl(tok text, k text, over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('memberType', 'advisor', 'firstName', 'Hacker', 'lastName', 'Form', 'birthDate', '2001-01-01',
    'chapterId', 'c0a00000-0000-4000-8000-000000000002', 'demId', 'FORM-ID', 'email', 'own-' || k || '@example.org',
    'phone', '+359' || lpad((abs(hashtext(k)) % 1000000000)::text, 9, '0'), 'password', 'Str0ng!Passw0rd', 'invitationToken', tok,
    'consents', jsonb_build_object('privacy', true, 'terms', true, 'photo', true),
    'consentVersions', jsonb_build_object('privacy', '2026-09', 'terms', '2026-09', 'photo', '2026-09')) || over
$$;
create function pg_temp.start_sql(pl jsonb, ip text default '10.9.0.1') returns text language sql as $$
  select format('select public.signup_start(%L::jsonb, %L, %L::bytea, %L::bytea)', pl, ip, '\xe1', '\xb1')
$$;
create function pg_temp.draft(pl jsonb, ip text) returns uuid language sql as $$
  select (tests.rows_as('service', pg_temp.start_sql(pl, ip) || ' as r') -> 0 -> 'r' ->> 'signupId')::uuid
$$;
create function pg_temp.finish(p_id uuid, p_uid uuid, p_email text) returns jsonb language plpgsql as $$
begin
  insert into auth.users (id, email) values (p_uid, p_email);
  perform tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', p_id, '\xe1', '\xb1'));
  return tests.rows_as('service', format('select public.signup_finalize(%L, %L) as r', p_id, p_uid)) -> 0 -> 'r';
end $$;

alter table public.members disable trigger require_audit;
alter table public.member_private disable trigger require_audit;
select pg_temp.person('adult', '2006-05-05');
select pg_temp.person('nobirth', null);
select pg_temp.person('minor', '2010-06-06');
select pg_temp.person('minor2', '2010-07-07');
select pg_temp.person('kid', '2014-06-06');
select pg_temp.person('elder', '2004-01-01');
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create function pg_temp.audit_since(a text) returns int language sql as $$
  select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = a
$$;

create temp table batch as select tests.rows_as('service', format('select public.service_wave_claim_batch(2::smallint, %L::uuid) as r', tests.uid('u-admin'))) -> 0 -> 'r' as r;
create function pg_temp.tok(k text) returns text language sql as $$
  select x ->> 'token' from batch, jsonb_array_elements(r) x where x ->> 'personId' = tests.uid(k)::text
$$;
select is((select jsonb_array_length(r) from batch), 6, 'six claim links were sent');

-- the preview ---------------------------------------------------------------------------------------------------------------
create temp table pv as select pg_temp.call('anon', format('public.invitation_preview(%L)', pg_temp.tok('adult'))) as r;
select is((select r ->> 'kind' from pv), 'claim', 'the preview says it is a claim');
select is((select (r ->> 'needsBirthDate') || '/' || (r ->> 'isMinor') || '/' || (r ->> 'underParentConsentAge') || '/' || (r ->> 'requiresParentEmail') from pv), 'false/false/false/false', 'an adult with a birth date needs nothing more');
select is((select r::text ~ '(2006-05-05|address|phone|belief|restricted)' from pv), false, 'the preview names no birth date, address, phone or restricted field');
select is(pg_temp.call('anon', format('public.invitation_preview(%L)', pg_temp.tok('nobirth'))) ->> 'needsBirthDate', 'true', 'a person without a birth date is asked for one');
select is(pg_temp.call('anon', format('public.invitation_preview(%L)', pg_temp.tok('minor'))) ->> 'requiresParentEmail', 'true', 'a minor needs a parent address');
select is(pg_temp.call('anon', format('public.invitation_preview(%L)', pg_temp.tok('kid'))) ->> 'underParentConsentAge', 'true', 'a child of 12 is under the parent consent age');
select is(pg_temp.err(format('select public.invitation_preview(%L)', 'no-such-token'), 'anon'), 'PT404|invitations.errors.invalidLink', 'an unknown token is not found');

-- one invitation per person -----------------------------------------------------------------------------------------------
select throws_ok(format($$ insert into public.invitations (token_hash, email, first_name, last_name, member_type, chapter_id, invited_by, inviter_name, expires_at, kind, person_id)
  values (sha256('dup'::bytea), 'dup@example.org', 'D', 'D', 'active', 'c0a00000-0000-4000-8000-000000000001', %L, '{"en":"A","bg":"А"}'::jsonb, now() + interval '1 day', 'claim', %L) $$,
  tests.uid('u-admin'), tests.uid('adult')), '23505', null, 'a second pending claim invitation for the person is refused');
select is((select count(*)::int from public.invitations where person_id = tests.uid('adult') and kind = 'claim'), 1, 'one invitation exists for the person');

-- the adult claim: the record decides, not the form ---------------------------------------------------------------------------
create temp table d_adult as select pg_temp.draft(pg_temp.pl(pg_temp.tok('adult'), 'adult'), '10.9.1.1') as id;
select is((select member_type || '/' || first_name || '/' || last_name || '/' || chapter_id::text || '/' || dem_id from public.signup_drafts where id = (select id from d_adult)),
  'active/Claim/Adult/c0a00000-0000-4000-8000-000000000001/CL-ADULT', 'type, names, chapter and DeM ID come from the record');
select is((select birth_date::text from public.signup_drafts where id = (select id from d_adult)), '2006-05-05', 'the birth date comes from the record');
select is((select consents from public.signup_drafts where id = (select id from d_adult)), '{"privacy":"2026-09","terms":"2026-09","photo":"2026-09"}'::jsonb, 'the single box holds three consents');
select is(pg_temp.finish((select id from d_adult), tests.uid('c-adult'), 'own-adult@example.org'), '{"status":"active"}'::jsonb, 'an adult with a pre-approved invitation is activated');
select is((select status || '/' || member_type || '/' || coalesce(dem_id, '-') || '/' || first_name_bg from public.members where user_id = tests.uid('c-adult')), 'active/active/CL-ADULT/Клейм', 'the member carries the record''s DeM ID and Bulgarian name');
select is((select claimed_user_id from public.person_records where id = tests.uid('adult')), tests.uid('c-adult'), 'the person record points at the account');
select is(internal.person_claim_state(p), 'claimed', 'the state is claimed') from public.person_records p where p.id = tests.uid('adult');
select is((select count(distinct batch_id)::int || '/' || count(*)::int from public.member_consents where user_id = tests.uid('c-adult')), '1/3', 'three consent rows share one batch');
select is((select count(distinct version)::int from public.member_consents where user_id = tests.uid('c-adult')), 1, 'and one version');
select is(pg_temp.audit_since('person.claimed'), 1, 'one person.claimed audit row');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'person.claimed' and (l.metadata::text || l.summary::text) ~* '(@|Adult|CL-ADULT)'), 0, 'the audit row holds no personal data');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl(pg_temp.tok('adult'), 'again'), '10.9.1.2')), 'PT422|invitations.errors.invalidLink', 'the token cannot be reused after acceptance');
select is((select status from public.invitations where person_id = tests.uid('adult')), 'accepted', 'the invitation is accepted');

-- a senior-aged active person becomes senior; a person without a birth date supplies it -----------------------------------------
create temp table d_elder as select pg_temp.draft(pg_temp.pl(pg_temp.tok('elder'), 'elder'), '10.9.2.1') as id;
select pg_temp.finish((select id from d_elder), tests.uid('c-elder'), 'own-elder@example.org');
select is((select member_type from public.members where user_id = tests.uid('c-elder')), 'senior', 'an active person aged 21 or more is a senior on claiming');
select is((select count(*)::int from (select pg_temp.err(pg_temp.start_sql((pg_temp.pl(pg_temp.tok('nobirth'), 'nobirth') - 'birthDate'), '10.9.2.2')) e) x where e <> 'ok'), 1, 'a claim without a birth date and none on record is refused');
create temp table d_nobirth as select pg_temp.draft(pg_temp.pl(pg_temp.tok('nobirth'), 'nobirth', '{"birthDate":"2001-02-02"}'), '10.9.2.3') as id;
select pg_temp.finish((select id from d_nobirth), tests.uid('c-nobirth'), 'own-nobirth@example.org');
select is((select birth_date::text || '/' || birth_date_self_declared::text from public.person_records where id = tests.uid('nobirth')), '2001-02-02/true', 'the supplied birth date is stored as self declared');

-- the single box ------------------------------------------------------------------------------------------------------------
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl(pg_temp.tok('minor'), 'box', '{"consents":{"privacy":true,"terms":true,"photo":false},"parentEmail":"parent-box@example.org"}'), '10.9.3.1')), 'PT422|signup.errors.consentRequired', 'a claim with the photo box unticked is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl(null, 'self', '{"invitationToken":null,"consents":{"privacy":true,"terms":true,"photo":false},"chapterId":"c0a00000-0000-4000-8000-000000000001","birthDate":"2000-01-01"}'), '10.9.3.2')), 'PT422|signup.errors.consentRequired', 'self-signup needs the single box too');
select is((select count(*)::int from public.signup_drafts where email in ('own-box@example.org', 'own-self@example.org')), 0, 'a refusal writes no draft');

-- a minor ---------------------------------------------------------------------------------------------------------------------
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl(pg_temp.tok('minor'), 'minor'), '10.9.4.1')), 'PT422|peopleDb.errors.parentEmailRequired', 'a minor must give a parent address');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl(pg_temp.tok('minor'), 'minor', '{"parentEmail":"minor@example.org"}'), '10.9.4.2')), 'PT422|peopleDb.errors.parentEmailRequired', 'the parent address must differ from the member''s own');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl(pg_temp.tok('minor'), 'minor', '{"parentEmail":"not-an-address"}'), '10.9.4.3')), 'PT422|peopleDb.errors.parentEmailRequired', 'and be a valid address');
create temp table d_minor as select pg_temp.draft(pg_temp.pl(pg_temp.tok('minor'), 'minor', '{"parentEmail":"shared-parent@example.org"}'), '10.9.4.4') as id;
select is((select parent_email::text from public.signup_drafts where id = (select id from d_minor)), 'shared-parent@example.org', 'the parent address is kept on the draft');
select is(pg_temp.finish((select id from d_minor), tests.uid('c-minor'), 'own-minor@example.org'), '{"status":"pending_verification"}'::jsonb, 'a minor stays pending');
select is((select status from public.members where user_id = tests.uid('c-minor')), 'pending', 'the member row is pending');
select is((select count(*)::int from public.invitations where kind = 'minor_claim' and email = 'shared-parent@example.org' and status = 'pending'), 1, 'one parent invitation was created');
select is((select i.member_type || '/' || i.child_dem_id || '/' || i.pre_approved::text || '/' || (i.child_user_id = tests.uid('c-minor'))::text from public.invitations i where i.kind = 'minor_claim' and i.email = 'shared-parent@example.org'), 'parent/CL-MINOR/false/true', 'for a parent, bound to the child, not pre-approved');
select is((select count(*)::int from public.email_outbox where key = 'peopleDb.notifications.parentInvite' and to_email = 'shared-parent@example.org'), 1, 'the parent''s e-mail is queued');
select is(pg_temp.audit_since('parent.invited'), 1, 'parent.invited is audited once');
create temp table d_minor2 as select pg_temp.draft(pg_temp.pl(pg_temp.tok('minor2'), 'minor2', '{"parentEmail":"shared-parent@example.org"}'), '10.9.4.5') as id;
select pg_temp.finish((select id from d_minor2), tests.uid('c-minor2'), 'own-minor2@example.org');
select is((select count(*)::int from public.invitations where kind = 'minor_claim' and email = 'shared-parent@example.org'), 1, 'a second child with the same parent address gets no second invitation');
select is((select minor_review_note from public.person_records where id = tests.uid('minor2')), 'parent_invited', 'it leaves a review note for parent_link_add');

-- a child under 14 ------------------------------------------------------------------------------------------------------------
create temp table d_kid as select pg_temp.draft(pg_temp.pl(pg_temp.tok('kid'), 'kid', '{"parentEmail":"kid-parent@example.org"}'), '10.9.5.1') as id;
select pg_temp.finish((select id from d_kid), tests.uid('c-kid'), 'own-kid@example.org');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('c-kid')), 0, 'a child under 14 has no consent rows until a parent gives them');
select is((select status from public.members where user_id = tests.uid('c-kid')), 'pending', 'and waits');

-- a rejected claim leaves the person record -------------------------------------------------------------------------------------
select is(pg_temp.call('u-admin', format('public.minor_review_decide(%L, ''reject'', ''Not a real member of this chapter.'')', tests.uid('c-minor2'))) ->> 'decision', 'reject', 'a verifier rejects the minor');
select is(internal.person_claim_state(p), 'lost', 'the person record is lost (claimable again)') from public.person_records p where p.id = tests.uid('minor2');
select is((select count(*)::int from public.person_records where id = tests.uid('minor2')), 1, 'the person record is kept');
select is((select count(*)::int from public.members where user_id = tests.uid('c-minor2')), 0, 'the account is erased');

select * from finish();
rollback;
