-- Accounts (M3.5): invitation_create / list / revoke / resend, the preview, authority per chapter,
-- server-side pre-approval, conflicts, lapsed invitations, idempotency, hashed tokens (bug 8).
begin;
select plan(76);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.inv(p text, pl jsonb, req uuid default null) returns jsonb language sql as $$
  select pg_temp.call(p, format('public.invitation_create(%L::jsonb, %L)', pl, req))
$$;
create function pg_temp.body(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('email', 'new.invitee@example.org', 'firstName', 'Nova', 'lastName', 'Invitee', 'memberType', 'active',
    'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'demId', 'DEM-NEW-7001', 'childDemId', null) || over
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
create function pg_temp.err(q text, p text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || ':' || v_msg;
  end;
  perform tests.reset();
  return 'ok';
end $$;

-- who may use the invitation RPCs
select ok(tests.throws_code('anon', 'select public.invitation_list()', '42501'), 'anon cannot list invitations');
select ok(tests.throws_code('u-member', 'select public.invitation_list()', 'PT403'), 'an ordinary member gets PT403 from invitation_list');
select ok(tests.throws_code('u-par1', format('select public.invitation_create(%L::jsonb)', pg_temp.body()), 'PT403'), 'a linked parent gets PT403 from invitation_create');
select ok(tests.throws_code('u-s01', format('select public.invitation_create(%L::jsonb)', pg_temp.body()), 'PT403'), 'the master councilor (neither permission) gets PT403 from invitation_create');
select ok(tests.throws_code('u-s01', 'select public.invitation_revoke(''70000000-0000-4000-8000-000000000001'')', 'PT403'), 'the master councilor gets PT403 from invitation_revoke');
select ok(tests.throws_code('u-s01', 'select public.invitation_resend(''70000000-0000-4000-8000-000000000001'')', 'PT403'), 'the master councilor gets PT403 from invitation_resend');
select ok(tests.throws_code('x-locked-pending', 'select public.invitation_list()', 'PT403'), 'a pending account holding ch_sec gets PT403');
select ok(tests.throws_code('x-locked-suspended', format('select public.invitation_create(%L::jsonb)', pg_temp.body()), 'PT403'), 'a suspended account holding ch_sec cannot invite');
select ok(tests.throws_code('x-locked-expelled', 'select public.invitation_revoke(''70000000-0000-4000-8000-000000000001'')', 'PT403'), 'an expelled account holding ch_sec cannot revoke');

-- list: exact keys, visible set equals the RLS set
create temp table l1 as select pg_temp.call('u-officer', 'public.invitation_list()') as r;
select is(tests.keys((select r from l1)), array['items', 'total'], 'the list returns {items,total}');
select is((select (r ->> 'total')::int from l1), 6, 'the secretary lists six ch-1 invitations');
select is(tests.keys((select r -> 'items' -> 0 from l1)), array['acceptedAt', 'acceptedUserId', 'chapterId', 'childDemId', 'createdAt', 'demId', 'email', 'expiresAt', 'firstName', 'id', 'invitedBy', 'lastName', 'memberType', 'preApproved', 'revokedAt', 'status'],
  'an invitation item has the exact key set (no token, hash or link)');
select is((select array_agg(x ->> 'id' order by x ->> 'id') from l1, jsonb_array_elements(r -> 'items') x), (select array_agg(r ->> 'id' order by r ->> 'id') from jsonb_array_elements(tests.rows_as('u-officer', 'select id from public.invitations')) r),
  'the visible set of the list equals the RLS set');
select is(tests.keys((select r -> 'items' -> 0 -> 'invitedBy' from l1)), array['avatarUrl', 'displayName', 'id'], 'invitedBy is a person ref');
select is((select x ->> 'status' from l1, jsonb_array_elements(r -> 'items') x where x ->> 'id' = '70000000-0000-4000-8000-000000000005'), 'expired', 'a pending invitation past its expiry is listed as expired');
select is((select x ->> 'status' from l1, jsonb_array_elements(r -> 'items') x where x ->> 'id' = '70000000-0000-4000-8000-000000000001'), 'pending', 'a live pending invitation is pending');
select is((pg_temp.call('u-officer', 'public.invitation_list(''{"status":"expired"}'')') ->> 'total')::int, 1, 'the status filter finds the expired invitation');
select is((pg_temp.call('u-officer', 'public.invitation_list(''{"status":"pending"}'')') ->> 'total')::int, 3, 'the status filter finds the three live pending invitations');
select is(jsonb_array_length(pg_temp.call('u-officer', 'public.invitation_list(''{"limit":2,"offset":0}'')') -> 'items'), 2, 'limit pages the list');
select is((pg_temp.call('x-ch2-chairman', 'public.invitation_list()') ->> 'total')::int, 1, 'the ch-2 chairman lists only the ch-2 invitation');
select is((pg_temp.call('u-national-officer', 'public.invitation_list()') ->> 'total')::int, 7, 'the national coordinator lists every chapter');
select is(pg_temp.call('u-officer', 'public.invitation_list()')::text !~ '(token|link|seed-token)', true, 'bug 8: no token or link in any listed invitation');

-- preview (bug 8)
create temp table pv as select tests.rows_as('anon', 'select public.invitation_preview(''seed-token-pending'') as r') -> 0 -> 'r' as r;
select is(tests.keys((select r from pv)), array['chapterName', 'emailHint', 'expiresAt', 'inviterName', 'isMinor', 'kind', 'memberType', 'needsBirthDate', 'requiresParentEmail', 'underParentConsentAge', 'valid'], 'bug 8: the preview has the slim key set');
select is((select r ->> 'emailHint' from pv), 'p***@example.org', 'bug 8: the e-mail is masked');
select is((select r::text ~* '(pending\.invitee|Petya|Pending|DEM-SEED|[0-9a-f]{8}-[0-9a-f]{4})' from pv), false, 'bug 8: no invitee e-mail, name, DeM ID or id in the preview');
select is((select r -> 'inviterName' ->> 'en' from pv), (select display_name_en from public.members where user_id = tests.uid('u-officer')), 'the preview names the inviter');
select is(pg_temp.err('select public.invitation_preview(''seed-token-revoked'')', 'anon'), 'PT404:invitations.errors.invalidLink', 'a revoked token gives the uniform PT404');
select is(pg_temp.err('select public.invitation_preview(''seed-token-expired'')', 'anon'), 'PT404:invitations.errors.invalidLink', 'an expired token gives the same PT404');
select is(pg_temp.err('select public.invitation_preview(''seed-token-accepted'')', 'anon'), 'PT404:invitations.errors.invalidLink', 'a used token gives the same PT404');
select is(pg_temp.err('select public.invitation_preview(''nope'')', 'anon'), 'PT404:invitations.errors.invalidLink', 'an unknown token gives the same PT404');
select is(pg_temp.err('select public.invitation_preview(null)', 'anon'), 'PT404:invitations.errors.invalidLink', 'a null token gives the same PT404');

-- create
create temp table c1 as select pg_temp.inv('u-officer', pg_temp.body('{"preApproved":true}'), '70000000-0000-4000-8000-0000000000e1') as r;
select is(tests.keys((select r from c1)), array['acceptedAt', 'acceptedUserId', 'chapterId', 'childDemId', 'createdAt', 'demId', 'email', 'expiresAt', 'firstName', 'id', 'invitedBy', 'lastName', 'link', 'memberType', 'preApproved', 'revokedAt', 'status', 'token'],
  'create returns the item keys plus the one-time token and link');
select is((select (r ->> 'preApproved')::boolean from c1), false, 'a secretary (no account.verify) cannot pre-approve: the input flag is ignored');
select is((select length(r ->> 'token') from c1), 64, 'the token is 32 random bytes in hex');
select is((select r ->> 'link' from c1), '/invite/' || (select r ->> 'token' from c1), 'the link carries the token');
select is((select token_hash from public.invitations where id = ((select r ->> 'id' from c1))::uuid), sha256(convert_to((select r ->> 'token' from c1), 'utf8')), 'only the sha256 of the token is stored');
select is((select count(*)::int from public.invitations i where i::text like '%' || (select r ->> 'token' from c1) || '%'), 0, 'the plaintext token is nowhere in the table');
select is((select r ->> 'expiresAt' from c1), '2026-06-15T00:00:00.000Z', 'an invitation lives 14 days');
select is((select count(*)::int from public.audit_log where action = 'invitation.created' and entity_id = (select r ->> 'id' from c1)), 1, 'exactly one invitation.created audit row');
select is((select count(*)::int from public.audit_log where entity_id = (select r ->> 'id' from c1) and (summary::text || metadata::text) ~* '(@|Nova|Invitee|DEM-NEW)'), 0, 'the audit row holds no e-mail, name or DeM ID');
select is((select (pg_temp.call('x-ch2-chairman', 'public.invitation_list()') ->> 'total')::int), 1, 'the new ch-1 invitation is invisible to the ch-2 chairman');
select is(pg_temp.err(format('select public.invitation_create(%L::jsonb)', pg_temp.body('{"chapterId":"c0a00000-0000-4000-8000-000000000002","email":"x2@example.org","demId":"DEM-NEW-7002"}')), 'u-officer'), 'PT404:dbCore.errors.notFound', 'the secretary cannot invite into ch-2 (masked as PT404)');
select is(pg_temp.err(format('select public.invitation_create(%L::jsonb)', pg_temp.body('{"email":"not-an-email"}')), 'u-officer'), 'PT422:validation.invalidEmail', 'an invalid e-mail is refused');
select is(pg_temp.err(format('select public.invitation_create(%L::jsonb)', pg_temp.body('{"memberType":"king"}')), 'u-officer'), 'PT422:validation.selectOption', 'an unknown member type is refused');

-- pre-approval is decided server-side
select is((pg_temp.inv('u-national-officer', pg_temp.body('{"email":"na1@example.org","demId":"DEM-NEW-7003"}')) ->> 'preApproved')::boolean, true, 'a national coordinator (account.verify) pre-approves an invitation with a DeM ID');
select is((pg_temp.inv('u-national-officer', pg_temp.body('{"email":"na2@example.org","demId":null}')) ->> 'preApproved')::boolean, false, 'no required ID: not pre-approved');
select is((pg_temp.inv('u-national-officer', pg_temp.body(jsonb_build_object('email', 'na3@example.org', 'memberType', 'parent', 'demId', null, 'childDemId', (select dem_id from public.members where user_id = tests.uid('u-s03'))))) ->> 'preApproved')::boolean, true, 'a parent invitation with a resolving child is pre-approved');
select is((pg_temp.inv('u-national-officer', pg_temp.body('{"email":"na4@example.org","memberType":"parent","demId":null,"childDemId":"DEM-BG-0000"}')) ->> 'preApproved')::boolean, false, 'a parent invitation with an unknown child is not pre-approved');
select is((pg_temp.inv('u-national-officer', pg_temp.body('{"email":"na5@example.org","memberType":"parent","demId":null,"childDemId":"DEM-BG-9011"}')) ->> 'preApproved')::boolean, false, 'a pending child does not count');
select is((pg_temp.inv('u-national-officer', pg_temp.body('{"email":"na6@example.org","memberType":"parent","demId":"DEM-IGNORED-1","childDemId":null}')) ->> 'demId'), null, 'a parent invitation never carries an own DeM ID');

-- conflicts and lapsed invitations
select is(pg_temp.err(format('select public.invitation_create(%L::jsonb)', pg_temp.body(jsonb_build_object('email', (select email::text from public.member_private where user_id = tests.uid('u-s03')), 'demId', 'DEM-NEW-7010'))), 'u-officer'), 'PT409:invitations.errors.alreadyMember', 'an e-mail that already has an account is PT409 alreadyMember');
select is(pg_temp.err(format('select public.invitation_create(%L::jsonb)', pg_temp.body('{"email":"pending.invitee@example.org","demId":"DEM-NEW-7011"}')), 'u-officer'), 'PT409:invitations.errors.alreadyInvited', 'a live invitation for the e-mail is PT409 alreadyInvited');
select is(pg_temp.err(format('select public.invitation_create(%L::jsonb)', pg_temp.body('{"email":"fresh@example.org","demId":"dem-bg-9001"}')), 'u-officer'), 'PT409:accounts.errors.demIdTaken', 'a DeM ID already held (compared upper-case) is PT409 demIdTaken');
select is(pg_temp.err(format('select public.invitation_create(%L::jsonb)', pg_temp.body('{"email":"fresh2@example.org","demId":"DEM-SEED-1001"}')), 'u-officer'), 'PT409:invitations.errors.alreadyInvited', 'a live invitation for the DeM ID is PT409 alreadyInvited');
create temp table lap as select pg_temp.inv('u-officer', pg_temp.body('{"email":"expired.invitee@example.org","demId":"DEM-SEED-1005"}')) as r;
select is((select r ->> 'status' from lap), 'pending', 'a lapsed invitation for the same e-mail and DeM ID does not block a new one');
select is((select status from public.invitations where id = '70000000-0000-4000-8000-000000000005'), 'revoked', 'the lapsed invitation was revoked first');
select is((select count(*)::int from public.audit_log where action = 'invitation.revoked' and entity_id = '70000000-0000-4000-8000-000000000005' and actor_id is null and metadata ->> 'reason' = 'expired'), 1, 'the system revocation is audited with reason expired');

-- idempotency
create temp table c2 as select pg_temp.inv('u-officer', pg_temp.body('{"email":"idem@example.org","demId":"DEM-NEW-7020"}'), '70000000-0000-4000-8000-0000000000e2') as r;
create temp table c2b as select pg_temp.inv('u-officer', pg_temp.body('{"email":"idem@example.org","demId":"DEM-NEW-7020"}'), '70000000-0000-4000-8000-0000000000e2') as r;
select is((select r ->> 'id' from c2b), (select r ->> 'id' from c2), 'a repeated request id returns the same invitation');
select is((select r ->> 'token' from c2b), null, 'the replay cannot return the one-time token again');
select is((select count(*)::int from public.audit_log where action = 'invitation.created' and request_id = '70000000-0000-4000-8000-0000000000e2'), 1, 'a replay writes no second audit row');
select is(pg_temp.err(format('select public.invitation_revoke(%L, %L)', (select r ->> 'id' from c2), '70000000-0000-4000-8000-0000000000e2'), 'u-officer'), 'PT409:dbCore.errors.requestIdReused', 'the same request id for another action is PT409');

-- revoke
create temp table rv as select pg_temp.call('u-officer', 'public.invitation_revoke(''70000000-0000-4000-8000-000000000001'')') as r;
select is((select r ->> 'status' from rv), 'revoked', 'the secretary revokes a ch-1 invitation');
select is((select count(*)::int from public.audit_log where action = 'invitation.revoked' and entity_id = '70000000-0000-4000-8000-000000000001' and actor_id = tests.uid('u-officer')), 1, 'one invitation.revoked row by the secretary');
select is(pg_temp.err('select public.invitation_revoke(''70000000-0000-4000-8000-000000000001'')', 'u-officer'), 'PT409:invitations.errors.notPending', 'a revoked invitation cannot be revoked again');
select is(pg_temp.err('select public.invitation_revoke(''70000000-0000-4000-8000-000000000006'')', 'u-officer'), 'PT409:invitations.errors.notPending', 'an accepted invitation cannot be revoked');
select is(pg_temp.err('select public.invitation_revoke(''70000000-0000-4000-8000-000000000007'')', 'u-officer'), 'PT404:dbCore.errors.notFound', 'a cross-chapter revoke is PT404');
select is(pg_temp.err('select public.invitation_revoke(''70000000-0000-4000-8000-000000000002'')', 'x-ch2-chairman'), 'PT404:dbCore.errors.notFound', 'the ch-2 chairman cannot revoke a ch-1 invitation');
select is(pg_temp.err('select public.invitation_revoke(gen_random_uuid())', 'u-officer'), 'PT404:dbCore.errors.notFound', 'an unknown invitation is PT404');
select is(pg_temp.err('select public.invitation_preview(''seed-token-pending'')', 'anon'), 'PT404:invitations.errors.invalidLink', 'a revoked invitation''s link stops working');

-- resend
create temp table rs as select pg_temp.call('u-officer', 'public.invitation_resend(''70000000-0000-4000-8000-000000000002'')') as r;
select is(tests.keys((select r from rs)), array['acceptedAt', 'acceptedUserId', 'chapterId', 'childDemId', 'createdAt', 'demId', 'email', 'expiresAt', 'firstName', 'id', 'invitedBy', 'lastName', 'link', 'memberType', 'preApproved', 'revokedAt', 'status', 'token'], 'resend returns a new one-time token and link');
select is(pg_temp.err('select public.invitation_preview(''seed-token-pre-active'')', 'anon'), 'PT404:invitations.errors.invalidLink', 'the old link stops working after a resend');
select is(tests.rows_as('anon', format('select public.invitation_preview(%L) as r', (select r ->> 'token' from rs))) -> 0 -> 'r' ->> 'valid', 'true', 'the new link works');
select is((select r ->> 'expiresAt' from rs), '2026-06-15T00:00:00.000Z', 'the expiry is extended to 14 days from now');
select is((select count(*)::int from public.audit_log where action = 'invitation.resent' and entity_id = '70000000-0000-4000-8000-000000000002'), 1, 'one invitation.resent row');
select is(pg_temp.err('select public.invitation_resend(''70000000-0000-4000-8000-000000000006'')', 'u-officer'), 'PT409:invitations.errors.notPending', 'an accepted invitation cannot be resent');
select is(pg_temp.err('select public.invitation_resend(''70000000-0000-4000-8000-000000000007'')', 'u-officer'), 'PT404:dbCore.errors.notFound', 'a cross-chapter resend is PT404');

select * from finish();
rollback;
