-- Accounts (M3.5): verification_list and verification_decide (approve, reject, parents, scope,
-- age boundary, duplicate DeM IDs, self decision, idempotency, audit).
begin;
select plan(72);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.decide(p text, uid uuid, d text, reason text default 'Not in the member list', req uuid default null) returns jsonb language sql as $$
  select pg_temp.call(p, format('public.verification_decide(%L, %L, %L, %L)', uid, d, reason, req))
$$;
create function pg_temp.hint(q text, p text) returns text language plpgsql as $$
declare v text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v = pg_exception_hint;
    perform tests.reset();
    return v;
  end;
  perform tests.reset();
  return null;
end $$;
create function pg_temp.mk_pending(p_id uuid, p_email text, p_type text, p_birth date, p_dem text, p_child text, p_chapter uuid default 'c0a00000-0000-4000-8000-000000000001') returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (p_id, p_email);
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg, member_type, status, chapter_id, is_fictional)
  values (p_id, split_part(p_email, '@', 1), 'Pend', 'Пенд', split_part(p_email, '@', 1), split_part(p_email, '@', 1), 'Pend ' || split_part(p_email, '@', 1), 'Пенд ' || split_part(p_email, '@', 1), p_type, 'pending', p_chapter, true);
  insert into public.member_private (user_id, email, phone, birth_date) values (p_id, p_email, '+359000000' || (700 + (random() * 99)::int), p_birth);
  insert into public.member_consents (user_id, kind, version) values (p_id, 'privacy', '2026-09'), (p_id, 'terms', '2026-09');
  insert into public.signup_requests (user_id, chapter_id, submitted_at, email_verified_at, phone_verified_at, claimed_dem_id, child_dem_id)
  values (p_id, p_chapter, internal.now(), internal.now(), internal.now(), p_dem, p_child);
  return p_id;
end $$;

-- list: who may call it
select ok(tests.throws_code('anon', 'select public.verification_list()', '42501'), 'anon cannot call verification_list');
select ok(tests.throws_code('u-member', 'select public.verification_list()', 'PT403'), 'an ordinary member gets PT403');
select ok(tests.throws_code('u-par1', 'select public.verification_list()', 'PT403'), 'a linked parent gets PT403');
select ok(tests.throws_code('u-officer', 'select public.verification_list()', 'PT403'), 'the secretary (member.access.manage, not account.verify) gets PT403');
select ok(tests.throws_code('u-s01', 'select public.verification_list()', 'PT403'), 'the master councilor gets PT403');
select ok(tests.throws_code('x-ch2-chairman', 'select public.verification_list()', 'PT403'), 'the ch-2 chairman gets PT403');
select ok(tests.throws_code('x-locked-pending', 'select public.verification_list()', 'PT403', 'dbCore.errors.forbidden'), 'a pending account holding a role gets PT403');
select ok(tests.throws_code('x-locked-suspended', 'select public.verification_list()', 'PT403'), 'a suspended account holding a role gets PT403');
select ok(tests.throws_code('x-locked-expelled', 'select public.verification_list()', 'PT403'), 'an expelled account holding a role gets PT403');
select is(pg_temp.hint('select public.verification_list()', 'x-locked-pending'), 'account_inactive', 'a locked account is told account_inactive');

-- list: content (u-s11 is the only request of the seed); a parent and an old-for-type request are added
select pg_temp.mk_pending('70000000-0000-4000-8000-0000000000c1', 'p.parent@example.org', 'parent', '1980-05-05', null, (select dem_id from public.members where user_id = tests.uid('u-s03')));
select pg_temp.mk_pending('70000000-0000-4000-8000-0000000000c2', 'p.old@example.org', 'active', '2000-05-05', 'DEM-NEW-0002', null);
select pg_temp.mk_pending('70000000-0000-4000-8000-0000000000c3', 'p.dup@example.org', 'active', '2008-05-05', 'dem-bg-9001', null);
select pg_temp.mk_pending('70000000-0000-4000-8000-0000000000c4', 'p.nochild@example.org', 'parent', '1980-05-05', null, 'DEM-BG-0000');
select pg_temp.mk_pending('70000000-0000-4000-8000-0000000000c5', 'p.pendchild@example.org', 'parent', '1980-05-05', null, 'DEM-BG-9011');
create temp table lst as select pg_temp.call('u-national-officer', 'public.verification_list()') as r;
select is(jsonb_array_length((select r from lst)), 6, 'the national coordinator sees the six pending requests');
select is((select r -> 0 ->> 'userId' from lst), tests.uid('u-s11')::text, 'oldest first');
select is(tests.keys((select r -> 0 from lst)), array['birthDate', 'chapterId', 'checks', 'childDemId', 'claimedDemId', 'consents', 'displayName', 'email', 'emailVerifiedAt', 'invitedBy', 'memberType', 'phone', 'phoneVerifiedAt', 'submittedAt', 'userId'], 'a request has the exact key set');
select is(tests.keys((select r -> 0 -> 'checks' from lst)), array['age', 'ageProblem', 'child', 'demIdHolder'], 'the checks have the exact key set');
select is((select r -> 0 -> 'checks' ->> 'age' from lst), '14', 'the age is computed on the review day');
select is((select x -> 'checks' ->> 'ageProblem' from lst, jsonb_array_elements(r) x where x ->> 'userId' = '70000000-0000-4000-8000-0000000000c2'), 'signup.checks.activeTooOld', 'a 26-year-old "active" member is flagged for the verifier');
select is((select x -> 'checks' -> 'demIdHolder' ->> 'id' from lst, jsonb_array_elements(r) x where x ->> 'userId' = '70000000-0000-4000-8000-0000000000c3'), (select user_id::text from public.members where upper(dem_id) = 'DEM-BG-9001'), 'a request claiming a held DeM ID shows its holder');
select is((select tests.keys(x -> 'checks' -> 'child') from lst, jsonb_array_elements(r) x where x ->> 'userId' = '70000000-0000-4000-8000-0000000000c1'), array['avatarUrl', 'chapterId', 'displayName', 'found', 'id', 'inVerifierScope'], 'the child check of an in-scope child names the child');
select is((select x -> 'checks' -> 'child' ->> 'inVerifierScope' from lst, jsonb_array_elements(r) x where x ->> 'userId' = '70000000-0000-4000-8000-0000000000c1'), 'true', 'a national verifier covers the child''s chapter');
select is((select x -> 'checks' -> 'child' from lst, jsonb_array_elements(r) x where x ->> 'userId' = '70000000-0000-4000-8000-0000000000c4'), '{"found": false, "inVerifierScope": false}'::jsonb, 'an unknown child shows found false and nothing else');
select is((select x -> 'checks' -> 'child' ->> 'found' from lst, jsonb_array_elements(r) x where x ->> 'userId' = '70000000-0000-4000-8000-0000000000c5'), 'false', 'a pending child is not found (children must be active)');
select is((select array_agg(c ->> 'kind' order by c ->> 'kind') from lst, jsonb_array_elements(r) x, jsonb_array_elements(x -> 'consents') c where x ->> 'userId' = '70000000-0000-4000-8000-0000000000c2'), array['privacy', 'terms'], 'the signed consents are listed');
select is((select count(*)::int from public.audit_log where action = 'member.private_viewed' and entity_type = 'verification'), 1, 'the list wrote member.private_viewed once for the call');
select is((select metadata -> 'fields' from public.audit_log where action = 'member.private_viewed' and entity_type = 'verification' order by seq desc limit 1), '["email", "phone", "birthDate"]'::jsonb, 'the read audit holds field names only');
select pg_temp.call('u-admin', 'public.verification_list()');
select is((select count(*)::int from public.audit_log where action = 'member.private_viewed' and entity_type = 'verification'), 2, 'a second call writes a second row (once per call)');
select is(jsonb_array_length(pg_temp.call('u-admin', 'public.verification_list()')), 6, 'the system administrator sees every chapter');

-- the verifier never sees their own request
select is((select count(*)::int from jsonb_array_elements(pg_temp.call('u-national-officer', 'public.verification_list()')) x where x ->> 'userId' = tests.uid('u-national-officer')::text), 0, 'the own request is excluded from the list');

-- decide: who may call it
select ok(tests.throws_code('anon', format('select public.verification_decide(%L, ''approve'', '''')', tests.uid('u-s11')), '42501'), 'anon cannot decide');
select ok(tests.throws_code('u-member', format('select public.verification_decide(%L, ''approve'', '''')', tests.uid('u-s11')), 'PT403'), 'an ordinary member cannot decide');
select ok(tests.throws_code('u-officer', format('select public.verification_decide(%L, ''approve'', '''')', tests.uid('u-s11')), 'PT403'), 'the secretary cannot decide (no account.verify)');
select ok(tests.throws_code('x-locked-suspended', format('select public.verification_decide(%L, ''approve'', '''')', tests.uid('u-s11')), 'PT403'), 'a locked account cannot decide');
select is(pg_temp.hint(format('select public.verification_decide(%L, ''approve'', '''')', tests.uid('u-national-officer')), 'u-national-officer'), 'self_action', 'deciding on oneself is PT403 self_action');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''approve'', '''')', tests.uid('u-s03')), 'PT404'), 'an active member is not a pending request: PT404');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''approve'', '''')', gen_random_uuid()), 'PT404'), 'an unknown id is PT404');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''maybe'', '''')', tests.uid('u-s11')), 'PT422'), 'an unknown decision is PT422');

-- approve: a pending member under 18 who is not a parent goes through minor_review_decide (13, 14, 16 and 17 are refused, 18 is not)
select pg_temp.mk_pending('70000000-0000-4000-8000-0000000000c6', 'p.teen13@example.org', 'active', '2013-05-05', 'DEM-NEW-0013', null);
select pg_temp.mk_pending('70000000-0000-4000-8000-0000000000c7', 'p.teen16@example.org', 'active', '2010-05-05', 'DEM-NEW-0016', null);
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''approve'', '''')', '70000000-0000-4000-8000-0000000000c6'), 'PT409', 'peopleDb.errors.minorNeedsReview'), 'a 13-year-old self-signup member cannot be approved in the ordinary queue');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''approve'', '''')', '70000000-0000-4000-8000-0000000000c7'), 'PT409', 'peopleDb.errors.minorNeedsReview'), 'nor a 16-year-old');
select ok(tests.throws_code('u-admin', format('select public.verification_decide(%L, ''approve'', '''')', tests.uid('u-s11')), 'PT409', 'peopleDb.errors.minorNeedsReview'), 'nor the 14-year-old of the seed, whoever decides');
select is((select count(*)::int from public.members where user_id in ('70000000-0000-4000-8000-0000000000c6', '70000000-0000-4000-8000-0000000000c7', tests.uid('u-s11')) and status = 'pending'), 3, 'the refused accounts stay pending');
select is((select count(*)::int from public.signup_requests where user_id in ('70000000-0000-4000-8000-0000000000c6', '70000000-0000-4000-8000-0000000000c7', tests.uid('u-s11'))), 3, 'their requests are untouched');
select is((select count(*)::int from public.audit_log where action = 'account.approved' and subject_user_id in ('70000000-0000-4000-8000-0000000000c6', '70000000-0000-4000-8000-0000000000c7', tests.uid('u-s11'))), 0, 'the refusals wrote no approval row');
select is(pg_temp.decide('u-national-officer', '70000000-0000-4000-8000-0000000000c7', 'reject', 'Please use the review of minors') ->> 'decision', 'reject', 'a minor can still be rejected in the ordinary queue');
select is((select count(*)::int from public.members where user_id = '70000000-0000-4000-8000-0000000000c7'), 0, 'the rejected 16-year-old is erased');
update public.member_private set birth_date = '2008-06-02' where user_id = tests.uid('u-s11');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''approve'', '''')', tests.uid('u-s11')), 'PT409', 'peopleDb.errors.minorNeedsReview'), 'age 17 on the review day: approval refused');
select is((select status from public.members where user_id = tests.uid('u-s11')), 'pending', 'the account stays pending');
update public.member_private set birth_date = '2008-06-01' where user_id = tests.uid('u-s11');
create temp table ap as select pg_temp.decide('u-national-officer', tests.uid('u-s11'), 'approve', '', '70000000-0000-4000-8000-0000000000aa') as r;
select is(tests.keys((select r from ap)), array['decision', 'displayName', 'userId'], 'the decision result has the exact keys');
select is((select status || '/' || dem_id || '/' || joined_at::text from public.members where user_id = tests.uid('u-s11')), 'active/DEM-SEED-1101/2026-06-01', 'the member is active with the claimed DeM ID and a join date');
select is((select count(*)::int from public.signup_requests where user_id = tests.uid('u-s11')), 0, 'the request is gone');
select is((select to_status || '/' || from_status from public.member_status_events where user_id = tests.uid('u-s11') order by created_at desc limit 1), 'active/pending', 'the status change is recorded');
select is((select count(*)::int from public.audit_log where action = 'account.approved' and subject_user_id = tests.uid('u-s11')), 1, 'exactly one account.approved row');
select ok(tests.notified(tests.uid('u-s11'), 'messages.notifications.accountVerified'), 'the member is told their account is verified');
select pg_temp.decide('u-national-officer', tests.uid('u-s11'), 'approve', '', '70000000-0000-4000-8000-0000000000aa');
select is((select count(*)::int from public.audit_log where action = 'account.approved' and subject_user_id = tests.uid('u-s11')), 1, 'a repeated request id writes nothing more');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''reject'', ''Some valid reason'', ''70000000-0000-4000-8000-0000000000aa'')', tests.uid('u-s11')), 'PT409', 'dbCore.errors.requestIdReused'), 'the same request id with another action is PT409');

-- duplicate DeM ID under upper()
select ok(tests.throws_code('u-admin', format('select public.verification_decide(%L, ''approve'', '''')', '70000000-0000-4000-8000-0000000000c3'), 'PT409', 'accounts.errors.demIdTaken'), 'a DeM ID held by someone else (compared upper-case) is PT409 demIdTaken');
select is((select status from public.members where user_id = '70000000-0000-4000-8000-0000000000c3'), 'pending', 'the account stays pending');
-- a flagged "active at 26" account is still approvable (the check only informs)
select is(pg_temp.decide('u-admin', '70000000-0000-4000-8000-0000000000c2', 'approve') ->> 'decision', 'approve', 'the system administrator approves an account the verifier was warned about');

-- parents
select is(pg_temp.decide('u-national-officer', '70000000-0000-4000-8000-0000000000c1', 'approve') ->> 'decision', 'approve', 'a parent with a known active child is approved');
select is((select array_agg(child_id) from public.parent_child_links where parent_id = '70000000-0000-4000-8000-0000000000c1' and ended_at is null), array[tests.uid('u-s03')], 'the child link is created from the child DeM ID resolved server-side');
select is((select metadata -> 'linkedChildIds' from public.audit_log where action = 'account.approved' and subject_user_id = '70000000-0000-4000-8000-0000000000c1'), to_jsonb(array[tests.uid('u-s03')]), 'the approval audit row lists the linked child ids');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''approve'', '''')', '70000000-0000-4000-8000-0000000000c4'), 'PT409', 'signup.errors.childNotFound'), 'an unknown child DeM ID is PT409 childNotFound');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''approve'', '''')', '70000000-0000-4000-8000-0000000000c5'), 'PT409', 'signup.errors.childNotFound'), 'a pending child cannot be linked');
select is((select count(*)::int from public.parent_child_links where parent_id in ('70000000-0000-4000-8000-0000000000c4', '70000000-0000-4000-8000-0000000000c5')), 0, 'no link was written for the refused parents');
select is((select status from public.members where user_id = '70000000-0000-4000-8000-0000000000c4'), 'pending', 'the parent stays pending');

-- reject
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''reject'', '''')', '70000000-0000-4000-8000-0000000000c4'), 'PT422', 'validation.tooShort'), 'a reason is required to reject');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''reject'', %L)', '70000000-0000-4000-8000-0000000000c4', repeat('x', 501)), 'PT422', 'validation.tooLong'), 'the reason is limited to 500 characters');
create temp table rj as select pg_temp.decide('u-national-officer', '70000000-0000-4000-8000-0000000000c4', 'reject', 'Nobody has this DeM ID') as r;
select is((select r ->> 'decision' from rj), 'reject', 'a rejection returns the decision');
select is((select (select count(*) from public.members where user_id = '70000000-0000-4000-8000-0000000000c4') + (select count(*) from public.member_private where user_id = '70000000-0000-4000-8000-0000000000c4')
  + (select count(*) from public.member_consents where user_id = '70000000-0000-4000-8000-0000000000c4') + (select count(*) from public.signup_requests where user_id = '70000000-0000-4000-8000-0000000000c4')
  + (select count(*) from public.onboarding_answers where user_id = '70000000-0000-4000-8000-0000000000c4') + (select count(*) from auth.users where id = '70000000-0000-4000-8000-0000000000c4'))::int, 0,
  'the applicant is gone from members, member_private, member_consents, signup_requests, onboarding_answers and auth');
select is((select count(*)::int from public.audit_log where action = 'account.rejected' and subject_user_id = '70000000-0000-4000-8000-0000000000c4'), 1, 'exactly one account.rejected row');
select is((select count(*)::int from public.audit_log where action = 'account.rejected' and (summary::text || metadata::text) ~* '(@|p\.nochild|Pend|1980|DEM-BG-0000)'), 0, 'the rejection audit row holds no name, e-mail, birth date or DeM ID');
select is((select metadata ->> 'reason' from public.audit_log where action = 'account.rejected' and subject_user_id = '70000000-0000-4000-8000-0000000000c4'), 'Nobody has this DeM ID', 'the reason is kept in the audit row');
select is(internal.audit_verify(), null, 'the audit chain is still valid');
select ok(tests.throws_code('u-national-officer', format('select public.verification_decide(%L, ''reject'', ''Another valid reason'')', '70000000-0000-4000-8000-0000000000c4'), 'PT404'), 'the erased applicant is gone: PT404');

select * from finish();
rollback;
