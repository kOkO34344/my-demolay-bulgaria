-- People registry (M2d.8): the parent of a child under 14 whose account still waits for approval may sign in to a restricted session
-- (access-token hook) to give the child's consent. The session reads no table and holds no permission; the only calls it can use are
-- get_me, my_subject, my_parent_children and parent_consent_give for its own child. A pending parent without a waiting under-14 child,
-- and every other pending account, is still refused by the hook.
begin;
select plan(81);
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
select pg_temp.person('kid2', '2014-09-09');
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

create function pg_temp.hook(p text) returns jsonb language sql as $$
  select public.custom_access_token_hook(jsonb_build_object('user_id', tests.uid(p), 'claims', '{}'::jsonb))
$$;
-- every public relation the persona role can select from, counted as the persona: names of those that return a row
create function pg_temp.visible(p text) returns text language plpgsql as $$
declare
  r record;
  n bigint;
  v_out text[] := '{}';
begin
  perform tests.as_persona(p);
  for r in select c.oid::regclass::text as rel from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where s.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') and has_table_privilege(current_user, c.oid, 'select')
            order by 1 loop
    execute format('select count(*) from %s', r.rel) into n;
    if n > 0 then v_out := v_out || (r.rel || '=' || n); end if;
  end loop;
  perform tests.reset();
  return coalesce(array_to_string(v_out, ','), '');
end $$;

-- the hook: a pending parent of a child under 14 gets a restricted token; nobody else pending does
select is(pg_temp.hook('p-b') -> 'claims', '{"app_status":"pending","app_member_type":"parent"}'::jsonb, 'the pending parent of a pending child under 14 gets a token with the pending claim');
select is(pg_temp.hook('p-b') -> 'error', null, 'and no error');
select is(pg_temp.hook('p-a') -> 'error' ->> 'message', 'account_pending', 'the pending parent of a 16-year-old is refused');
select is(pg_temp.hook('u-s11') -> 'error' ->> 'message', 'account_pending', 'a pending account that is not a parent is refused');
select is(pg_temp.hook('c-kid') -> 'error' ->> 'message', 'account_pending', 'the pending child under 14 is refused');
select is(pg_temp.hook('c-teen') -> 'error' ->> 'message', 'account_pending', 'the pending 16-year-old is refused');
select is(pg_temp.hook('p-b') -> 'error', null, 'the hook is stable across calls');

-- a forged pending parent: a self-signup that types the DeM ID of a child whose real parent has not signed up yet
select pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('kid2'), 'kid2', '{"parentEmail":"parent-c@example.org"}'), '10.7.1.3'), tests.uid('c-kid2'), 'own-kid2@example.org');
select is((select claimed_dem_id from public.signup_requests where user_id = tests.uid('c-kid2')), 'CL-KID2', 'the child claim carries the DeM ID of its person record');
select pg_temp.finish(pg_temp.draft(pg_temp.pl(null, 'forger', '{"memberType":"parent","childDemId":"CL-KID2","demId":null,"birthDate":"1980-03-03","email":"forger@example.org","invitationToken":null,"chapterId":"c0a00000-0000-4000-8000-000000000001"}'), '10.7.1.4'), tests.uid('p-forger'), 'forger@example.org');
select is((select status from public.members where user_id = tests.uid('p-forger')), 'pending', 'the forger is a pending parent');
select is(internal.minor_parent_of(tests.uid('c-kid2')), tests.uid('p-forger'), 'the review (minor_parent_of) still sees the forged DeM ID match as a candidate');
select is(internal.minor_parent_trusted_of(tests.uid('c-kid2')), null, 'but the trusted linkage names nobody for that child');
select is(internal.minor_parent_trusted_of(tests.uid('c-kid')), tests.uid('p-b'), 'and names the parent the child typed for the other child');
select is(pg_temp.hook('p-forger') -> 'error' ->> 'message', 'account_pending', 'the forger gets no token');
select is(pg_temp.call('p-forger', 'public.my_parent_children()'), '[]'::jsonb, 'my_parent_children returns nothing for the forger');
select is(pg_temp.err(format('select public.parent_consent_give(%L)', tests.uid('c-kid2')), 'p-forger'), 'PT404|dbCore.errors.notFound', 'parent_consent_give is refused for the forger');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('c-kid2') and given_by_user_id is not null), 0, 'and wrote no consent');

-- what the restricted session can do
select is(pg_temp.call('p-b', 'public.my_subject()') ->> 'accountStatus', 'pending', 'my_subject reports the pending status');
select is(pg_temp.call('p-b', 'public.my_subject()') -> 'roles', '[]'::jsonb, 'and no role');
select is(pg_temp.call('p-b', 'public.my_subject()') -> 'linkedMemberIds', '[]'::jsonb, 'and no linked member ids');
select is(pg_temp.call('p-b', 'public.get_me()') ->> 'userId', tests.uid('p-b')::text, 'get_me returns the own profile');
select is(pg_temp.call('p-b', 'public.my_parent_children()') -> 0 ->> 'id', tests.uid('c-kid')::text, 'my_parent_children names the child');
select is(pg_temp.call('p-b', 'public.my_parent_children()') -> 0 ->> 'parentConsent', 'needed', 'whose consent is needed');
select is(jsonb_array_length(pg_temp.call('p-b', 'public.my_parent_children()')), 1, 'and only that child');
select is(pg_temp.call('p-b', 'public.can_i(''feed.read'', ''{}'')'), 'false'::jsonb, 'can() is false for a read permission');
select is(pg_temp.call('p-b', 'public.can_i(''account.verify'', ''{}'')'), 'false'::jsonb, 'can() is false for a verifier permission');
-- the only relations any pending or signed-out caller reads are public reference data: chapter names (chapters_select_all, using true for every authenticated),
-- the consent texts, and the two public views
select ok(pg_temp.visible('p-b') ~ '^chapters=[0-9]+,consent_documents=[0-9]+,public_chapters=[0-9]+,public_posts=[0-9]+$', 'the pending parent reads only chapter names, consent texts and the public views: no member, event, post, message or consent row');
select is(pg_temp.visible('p-b'), pg_temp.visible('x-locked-pending'), 'the same as another pending account');
select is((select count(*)::int from internal.effective_grants_for(tests.uid('p-b'), internal.now())), 0, 'the pending parent holds no grant');
select is(internal.can_for(tests.uid('p-b'), 'event.read', '{}', internal.now()), false, 'can_for is false');
select is(pg_temp.call('p-b', 'app.is_active()'), 'false'::jsonb, 'app.is_active() stays false for a pending account (RLS keys on it)');
select is(pg_temp.err('select public.get_event(gen_random_uuid())', 'p-b'), 'PT403|dbCore.errors.forbidden', 'the pending parent cannot open events');
select is(pg_temp.err('select public.get_ticket(gen_random_uuid())', 'p-b'), 'PT403|dbCore.errors.forbidden', 'nor the help desk');
select is(pg_temp.call('p-b', 'public.notification_unread_count()'), '0'::jsonb, 'nor see notifications');
select is(pg_temp.err('select public.minor_review_list()', 'p-b'), 'PT403|dbCore.errors.forbidden', 'the pending parent cannot list the review');
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-kid')), 'p-b'), 'PT403|dbCore.errors.forbidden', 'nor decide it');
select is(pg_temp.err(format('select public.parent_link_add(%L, %L)', tests.uid('p-b'), tests.uid('c-teen')), 'p-b'), 'PT403|dbCore.errors.forbidden', 'nor link a parent to a child');
select is(pg_temp.err('select public.update_own_profile(''{"bio":"x"}'')', 'p-b'), 'PT403|dbCore.errors.forbidden', 'nor edit the profile');

-- parent_consent_give: own under-14 child only
select is(pg_temp.err(format('select public.parent_consent_give(%L)', tests.uid('c-teen')), 'p-b'), 'PT404|dbCore.errors.notFound', 'another parent''s child is refused');
select is(pg_temp.err(format('select public.parent_consent_give(%L)', tests.uid('p-a')), 'p-b'), 'PT404|dbCore.errors.notFound', 'a parent account is refused as a child');
select is(pg_temp.err(format('select public.parent_consent_give(%L)', tests.uid('u-member')), 'p-b'), 'PT404|dbCore.errors.notFound', 'an unrelated member is refused');
select is((select count(*)::int from public.member_consents where user_id in (tests.uid('c-teen'), tests.uid('u-member')) and given_by_user_id = tests.uid('p-b')), 0, 'the refusals wrote nothing');
select is(pg_temp.call('p-b', format('public.parent_consent_give(%L)', tests.uid('c-kid'))) ->> 'given', 'true', 'the pending parent gives the consent for their own child under 14');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('c-kid') and given_by_user_id = tests.uid('p-b')), 3, 'three consent rows exist, given by the parent');
select is(pg_temp.call('p-b', 'public.my_parent_children()') -> 0 ->> 'parentConsent', 'given', 'the flag turns to given');
select is(pg_temp.hook('p-b') -> 'error', null, 'the parent still holds a restricted token until the account opens');
select is(pg_temp.visible('p-b'), pg_temp.visible('x-locked-pending'), 'and still reads nothing more than any pending account');

-- the review moves on, and both accounts open together
select is((select x ->> 'status' from jsonb_array_elements(pg_temp.call('u-admin', 'public.minor_review_list()')) x where x ->> 'childId' = tests.uid('c-kid')::text), 'ready', 'the child is ready for the verifier');
select is(pg_temp.call('u-admin', format('public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-kid'))) is not null, true, 'the administrator approves');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-kid'), tests.uid('p-b')) and status = 'active'), 2, 'child and parent are active');
select is(pg_temp.hook('p-b') -> 'claims', '{"app_status":"active","app_member_type":"parent"}'::jsonb, 'the hook now issues the ordinary token');
select is(pg_temp.hook('c-kid') -> 'claims' ->> 'app_status', 'active', 'for the child too');

-- a child who signed up without an invitation (no person record) and a parent who typed the child's DeM ID: untrusted until an administrator links them
select pg_temp.finish(pg_temp.draft(pg_temp.pl(null, 'ss-kid', '{"memberType":"active","demId":"SS-KID13","birthDate":"2013-06-06","invitationToken":null,"chapterId":"c0a00000-0000-4000-8000-000000000001"}'), '10.7.2.1'), tests.uid('c-ss'), 'own-ss-kid@example.org');
select pg_temp.finish(pg_temp.draft(pg_temp.pl(null, 'ss-par', '{"memberType":"parent","childDemId":"SS-KID13","demId":null,"birthDate":"1980-03-03","invitationToken":null,"chapterId":"c0a00000-0000-4000-8000-000000000001"}'), '10.7.2.2'), tests.uid('p-ss'), 'own-ss-par@example.org');
select is((select count(*)::int from public.person_records where claimed_user_id = tests.uid('c-ss')), 0, 'the self-signup child has no person record');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-ss'), tests.uid('p-ss')) and status = 'pending'), 2, 'the self-signup child and their parent wait');
select is(internal.minor_parent_of(tests.uid('c-ss')), tests.uid('p-ss'), 'the review sees the DeM ID match as a candidate');
select is(internal.minor_parent_trusted_of(tests.uid('c-ss')), null, 'but nobody is trusted for the child yet');
select is(pg_temp.hook('p-ss') -> 'error' ->> 'message', 'account_pending', 'the parent that typed the DeM ID only gets no token');
select is(pg_temp.call('p-ss', 'public.my_parent_children()'), '[]'::jsonb, 'and sees no child');
select is(pg_temp.err(format('select public.parent_consent_give(%L)', tests.uid('c-ss')), 'p-ss'), 'PT404|dbCore.errors.notFound', 'and cannot give the consent');
select is(pg_temp.call('u-admin', format('public.parent_link_add(%L, %L)', tests.uid('p-ss'), tests.uid('c-ss'))) ->> 'linked', 'true', 'the administrator links the parent to the pending self-signup child');
select is((select count(*)::int from public.parent_child_links where parent_id = tests.uid('p-ss') and child_id = tests.uid('c-ss') and ended_at is null and source = 'admin'), 1, 'one open admin link exists');
select is(internal.minor_parent_trusted_of(tests.uid('c-ss')), tests.uid('p-ss'), 'the parent is now trusted for the child');
select is(internal.pending_parent_awaiting_consent(tests.uid('p-ss')), true, 'the pending parent awaits the consent');
select is(pg_temp.hook('p-ss') -> 'claims', '{"app_status":"pending","app_member_type":"parent"}'::jsonb, 'and gets the restricted token');
select is(pg_temp.call('p-ss', 'public.my_parent_children()') -> 0 ->> 'id', tests.uid('c-ss')::text, 'my_parent_children names the child');
select is(pg_temp.call('p-ss', format('public.parent_consent_give(%L)', tests.uid('c-ss'))) ->> 'given', 'true', 'the pending parent gives the consent');
select is(pg_temp.call('u-admin', format('public.parent_link_add(%L, %L)', tests.uid('p-ss'), tests.uid('c-ss'))) ->> 'linked', 'true', 'a second link call is accepted');
select is((select count(*)::int from public.parent_child_links where parent_id = tests.uid('p-ss') and child_id = tests.uid('c-ss')), 1, 'and creates no second link');
select is(pg_temp.call('u-admin', format('public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-ss'))) is not null, true, 'the administrator approves the self-signup child and the parent');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-ss'), tests.uid('p-ss')) and status = 'active')
        + (select count(*)::int from public.parent_child_links where parent_id = tests.uid('p-ss') and child_id = tests.uid('c-ss') and ended_at is null and source = 'admin'), 3, 'both are active and the one link keeps its admin source');

-- an administrator's link is the trust step: the parent's typed child DeM ID need not match the child's claimed one
select pg_temp.finish(pg_temp.draft(pg_temp.pl(null, 'ss2-kid', '{"memberType":"active","demId":"SS-KID16","birthDate":"2010-06-06","invitationToken":null,"chapterId":"c0a00000-0000-4000-8000-000000000001"}'), '10.7.2.3'), tests.uid('c-ss2'), 'own-ss2-kid@example.org');
select pg_temp.finish(pg_temp.draft(pg_temp.pl(null, 'ss2-par', '{"memberType":"parent","childDemId":"TYPED-WRONG","demId":null,"birthDate":"1979-03-03","invitationToken":null,"chapterId":"c0a00000-0000-4000-8000-000000000001"}'), '10.7.2.4'), tests.uid('p-ss2'), 'own-ss2-par@example.org');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-ss2'), tests.uid('p-ss2')) and status = 'pending'), 2, 'a 16-year-old self-signup child and a parent with a different typed DeM ID wait');
select is(internal.minor_parent_of(tests.uid('c-ss2')), null, 'the review finds no parent for the child yet');
select is(pg_temp.err(format('select public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-ss2')), 'u-admin'), 'PT409|peopleDb.errors.parentMissing', 'approval without a parent is refused');
select is(pg_temp.call('u-admin', format('public.parent_link_add(%L, %L)', tests.uid('p-ss2'), tests.uid('c-ss2'))) ->> 'linked', 'true', 'the administrator links them');
select is((select count(*)::int from public.parent_child_links where parent_id = tests.uid('p-ss2') and child_id = tests.uid('c-ss2') and ended_at is null and source = 'admin'), 1, 'one open admin link exists');
select is(pg_temp.call('u-admin', format('public.minor_review_decide(%L, ''approve'', null)', tests.uid('c-ss2'))) ->> 'parentId', tests.uid('p-ss2')::text, 'the review approves the pair: the typed DeM ID is not compared when an admin link exists');
select is((select count(*)::int from public.members where user_id in (tests.uid('c-ss2'), tests.uid('p-ss2')) and status = 'active')
        + (select count(*)::int from public.parent_child_links where parent_id = tests.uid('p-ss2') and child_id = tests.uid('c-ss2') and ended_at is null and source = 'admin'), 3, 'both are active and the link keeps its admin source');

-- the other pending parent, and the helper's privileges
select is(pg_temp.hook('p-a') -> 'error' ->> 'message', 'account_pending', 'the other pending parent is still refused');
select is(has_function_privilege('authenticated', 'internal.pending_parent_awaiting_consent(uuid)', 'execute'), false, 'authenticated cannot call the new helper');
select is(has_function_privilege('anon', 'internal.pending_parent_awaiting_consent(uuid)', 'execute'), false, 'nor anon');
select is(has_function_privilege('authenticated', 'internal.minor_parent_trusted_of(uuid)', 'execute') or has_function_privilege('authenticated', 'internal.parent_may_act_for(uuid, uuid)', 'execute') or has_function_privilege('authenticated', 'internal.parent_child_trusted(uuid, uuid)', 'execute'), false, 'authenticated cannot call the trust helpers');

select * from finish();
rollback;
