-- People registry (M2d.1): minors and parents. The review needs both accounts and, under 14, the parent's consents; approve activates and
-- links both; reject needs a reason and leaves the person record claimable; the verifier needs account.verify over both chapters;
-- parent_link_add and parent_consent_give refusals; the parent of a 14-year-old cannot consent for them.
begin;
select plan(50);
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
select pg_temp.person('teen', '2010-06-06');
select pg_temp.person('kid', '2014-06-06');
select pg_temp.person('sib', '2011-03-03');
select pg_temp.person('grown', '2005-03-03');
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create function pg_temp.audit_since(a text) returns int language sql as $$
  select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = a
$$;
create temp table batch as select tests.rows_as('service', format('select public.service_wave_claim_batch(2::smallint, %L::uuid) as r', tests.uid('u-admin'))) -> 0 -> 'r' as r;
create function pg_temp.tok(k text) returns text language sql as $$
  select x ->> 'token' from batch, jsonb_array_elements(r) x where x ->> 'personId' = tests.uid(k)::text
$$;
-- the parent's one-time link, read from the outbox as the sender would
create function pg_temp.ptok(p_email text) returns text language sql as $$
  select substring(params ->> 'link' from '/invite/(.*)$') from public.email_outbox where to_email = p_email and key = 'peopleDb.notifications.parentInvite' order by id desc limit 1
$$;
create function pg_temp.parent(k text, p_email text) returns uuid language plpgsql as $$
begin
  perform pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.ptok(p_email), 'par-' || k, '{"birthDate":"1980-02-02"}'), '10.8.' || (abs(hashtext(k)) % 200) || '.1'), tests.uid('p-' || k), 'par-' || k || '@example.org');
  return tests.uid('p-' || k);
end $$;

-- claims: the teen and the kid (under 14), their parents sign up through the parent invitations
select pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('teen'), 'teen', '{"parentEmail":"parent-a@example.org"}'), '10.7.1.1'), tests.uid('c-teen'), 'own-teen@example.org');
select pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('kid'), 'kid', '{"parentEmail":"parent-b@example.org"}'), '10.7.1.2'), tests.uid('c-kid'), 'own-kid@example.org');
select pg_temp.parent('a', 'parent-a@example.org');
select pg_temp.parent('b', 'parent-b@example.org');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-teen'), tests.uid('c-kid'), tests.uid('p-a'), tests.uid('p-b')) and status = 'pending'), 4, 'two minors and two parents wait');

-- minor_review_list --------------------------------------------------------------------------------------------------------
create temp table rl as select pg_temp.call('u-admin', 'public.minor_review_list()') as r;
select is((select count(*)::int from rl, jsonb_array_elements(r) x where x ->> 'childId' in (tests.uid('c-teen')::text, tests.uid('c-kid')::text)), 2, 'the two new minors are listed');
select is((select x ->> 'status' from rl, jsonb_array_elements(r) x where x ->> 'childId' = tests.uid('c-teen')::text), 'ready', 'a 16-year-old with a parent account is ready');
select is((select x ->> 'status' from rl, jsonb_array_elements(r) x where x ->> 'childId' = tests.uid('c-kid')::text), 'waiting_consent', 'a child under 14 waits for the parent''s consent');
select is((select x ->> 'parentEmailDomain' from rl, jsonb_array_elements(r) x where x ->> 'childId' = tests.uid('c-teen')::text), 'example.org', 'only the parent''s e-mail domain is shown');
select is((select r::text ~ '(@|2010-06-06|2014-06-06|[+]359)' from rl), false, 'the list holds no e-mail, birth date or phone');
select is((select (x -> 'child' ->> 'age') || '/' || (x -> 'parent' ->> 'age') from rl, jsonb_array_elements(r) x where x ->> 'childId' = tests.uid('c-teen')::text), '16/46', 'ages are numbers');
select is(pg_temp.err('select public.minor_review_list()', 'u-member'), 'PT403|dbCore.errors.forbidden', 'a plain member cannot list the review');
select is(pg_temp.err('select public.minor_review_list()', 'x-ch2-chairman'), 'PT403|dbCore.errors.forbidden', 'a chapter chairman without account.verify cannot list the review');

-- parent_consent_give ----------------------------------------------------------------------------------------------------
select is(pg_temp.err(format('select public.parent_consent_give(%L)', tests.uid('c-teen')), 'p-a'), 'PT409|peopleDb.errors.childGivesOwnConsent', 'the parent of a 16-year-old cannot consent for them');
select is(pg_temp.err(format('select public.parent_consent_give(%L)', tests.uid('c-kid')), 'p-a'), 'PT404|dbCore.errors.notFound', 'a parent cannot consent for another parent''s child');
select is(pg_temp.err(format('select public.parent_consent_give(%L)', tests.uid('c-kid')), 'u-member'), 'PT403|dbCore.errors.forbidden', 'a non-parent cannot give a child''s consent');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('c-kid')), 0, 'refusals wrote no consent row');
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-kid')), 'u-admin'), 'PT409|peopleDb.errors.parentConsentMissing', 'approve needs the parent''s consent for a child under 14');
select is((select status from public.members where user_id = tests.uid('c-kid')), 'pending', 'a refused approve changes nothing');
select is(pg_temp.call('p-b', format('public.parent_consent_give(%L)', tests.uid('c-kid'))), jsonb_build_object('childId', tests.uid('c-kid'), 'given', true), 'the parent gives the three consents');
select is((select count(distinct batch_id)::int || '/' || count(*)::int || '/' || count(distinct given_by_user_id)::int from public.member_consents where user_id = tests.uid('c-kid')), '1/3/1', 'three rows, one batch, one giver');
select is((select given_by_user_id from public.member_consents where user_id = tests.uid('c-kid') limit 1), tests.uid('p-b'), 'given by the parent');
select pg_temp.call('p-b', format('public.parent_consent_give(%L)', tests.uid('c-kid')));
select is((select count(*)::int from public.member_consents where user_id = tests.uid('c-kid')), 3, 'a second call adds nothing');
select is(pg_temp.audit_since('parent.consent_given'), 1, 'one audit row, no repeat');
select is((select x ->> 'status' from jsonb_array_elements(pg_temp.call('u-admin', 'public.minor_review_list()')) x where x ->> 'childId' = tests.uid('c-kid')::text), 'ready', 'the child is now ready');

-- decide: refusals write nothing ---------------------------------------------------------------------------------------------
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''maybe'', null)', tests.uid('c-teen')), 'u-admin'), 'PT422|dbCore.errors.invalidInput', 'an unknown decision is refused');
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''reject'', ''no'')', tests.uid('c-teen')), 'u-admin'), 'PT422|validation.tooShort', 'a rejection needs a reason');
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-teen')), 'u-member'), 'PT403|dbCore.errors.forbidden', 'a plain member cannot decide');
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-teen')), 'x-ch2-chairman'), 'PT403|dbCore.errors.forbidden', 'a chapter chairman without account.verify is refused');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-teen'), tests.uid('p-a'), tests.uid('c-kid'), tests.uid('p-b')) and status = 'pending'), 4, 'nothing changed');
-- the verifier needs account.verify over both chapters: move the parent to chapter 2 for a moment
update public.members set chapter_id = 'c0a00000-0000-4000-8000-000000000002' where user_id = tests.uid('p-a');
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-teen')), 'u-officer'), 'PT403|dbCore.errors.forbidden', 'a verifier of the child''s chapter only is refused when the parent is in another chapter');
select is((select status from public.members where user_id = tests.uid('c-teen')), 'pending', 'and nothing was written');
update public.members set chapter_id = 'c0a00000-0000-4000-8000-000000000001' where user_id = tests.uid('p-a');

-- approve --------------------------------------------------------------------------------------------------------------------
select is(pg_temp.call('u-admin', format('public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-teen'))) ->> 'decision', 'approve', 'the verifier approves the teen and the parent together');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-teen'), tests.uid('p-a')) and status = 'active'), 2, 'both accounts are active');
select is((select source from public.parent_child_links where parent_id = tests.uid('p-a') and child_id = tests.uid('c-teen') and ended_at is null), 'minor_claim', 'they are linked with the source minor_claim');
select is(pg_temp.audit_since('minor.review_approved'), 1, 'one minor.review_approved row');
select is((select metadata from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'minor.review_approved'), '{"decision":"approve"}'::jsonb, 'with the decision only');
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-teen')), 'u-admin'), 'PT404|dbCore.errors.notFound', 'a decided child is no longer in the review');

-- parent_link_add: a sibling shares the parent -----------------------------------------------------------------------------------
select pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('sib'), 'sib', '{"parentEmail":"parent-a@example.org"}'), '10.7.2.1'), tests.uid('c-sib'), 'own-sib@example.org');
select is((select count(*)::int from public.invitations where kind = 'minor_claim' and email = 'parent-a@example.org'), 1, 'the existing parent account gets no second invitation');
select is(pg_temp.err(format('select public.parent_link_add(%L, %L)', tests.uid('p-a'), tests.uid('c-sib')), 'u-member'), 'PT403|dbCore.errors.forbidden', 'only a verifier links a parent');
select is(pg_temp.err(format('select public.parent_link_add(%L, %L)', tests.uid('c-teen'), tests.uid('c-sib')), 'u-admin'), 'PT404|dbCore.errors.notFound', 'the parent must be a parent account');
select is(pg_temp.err(format('select public.parent_link_add(%L, %L)', tests.uid('p-a'), tests.uid('c-teen')), 'x-ch2-chairman'), 'PT403|dbCore.errors.forbidden', 'a chapter chairman without account.verify is refused');
select is((select count(*)::int from public.parent_child_links where parent_id = tests.uid('p-a')), 1, 'refusals linked nothing');
select is(pg_temp.call('u-admin', format('public.parent_link_add(%L, %L)', tests.uid('p-a'), tests.uid('c-sib'))), jsonb_build_object('parentId', tests.uid('p-a'), 'childId', tests.uid('c-sib'), 'linked', false), 'a pending child is bound to the parent for the review');
select is(pg_temp.call('u-admin', format('public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-sib'))) ->> 'parentId', tests.uid('p-a')::text, 'the review of the sibling finds the existing parent');
select is((select count(*)::int from public.parent_child_links where parent_id = tests.uid('p-a') and ended_at is null), 2, 'the parent now has two linked children');
select is(pg_temp.audit_since('parent.linked'), 1, 'parent.linked is audited');

-- reject ----------------------------------------------------------------------------------------------------------------------
select is(pg_temp.call('u-admin', format('public.minor_review_decide(%L, ''reject'', ''The parent address is not the guardian of this member.'')', tests.uid('c-kid'))) ->> 'decision', 'reject', 'the verifier rejects the child and the pending parent');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-kid'), tests.uid('p-b'))), 0, 'both signups are erased');
select is(internal.person_claim_state(p), 'lost', 'the person record returns to lost') from public.person_records p where p.id = tests.uid('kid');
select is((select count(*)::int from public.person_records where id = tests.uid('kid')), 1, 'the person record stays');
select is(pg_temp.audit_since('minor.review_rejected'), 1, 'one minor.review_rejected row');
select is((select metadata from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'minor.review_rejected'), '{"decision":"reject"}'::jsonb, 'with the decision only');

-- an adult is not a minor for parent_link_add
select pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('grown'), 'grown'), '10.7.3.1'), tests.uid('c-grown'), 'own-grown@example.org');
select is(pg_temp.err(format('select public.parent_link_add(%L, %L)', tests.uid('p-a'), tests.uid('c-grown')), 'u-admin'), 'PT409|peopleDb.errors.childNotMinor', 'a parent cannot be linked to an adult');

select * from finish();
rollback;
