-- People registry (M2d.1): rollout waves. person_set_wave, waves_list, wave_preview (counts only), wave_close and
-- service_wave_claim_batch (skips claimed and already invited people, caps at 100, rotates a token on reminder, refuses a
-- fourth reminder and a reminder within 7 days, returns a token once, keeps one pending invitation per person).
begin;
select plan(68);
select tests.set_now('2026-12-22 09:00:00+00');

create function pg_temp.err(p text, q text) returns text language plpgsql as $$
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
  return 'no error';
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.person(k text, over jsonb default '{}') returns uuid language plpgsql as $$
begin
  insert into public.person_records (id, import_key, first_name_en, last_name_en, member_type, chapter_id, source, dem_id, email, birth_date, rollout_wave, is_fictional)
  values (tests.uid(k), k, 'Wave', k, coalesce(over ->> 'memberType', 'active'), coalesce((over ->> 'chapter')::uuid, 'c0a00000-0000-4000-8000-000000000001'), 'manual',
          case when over ? 'noDem' then null else 'W-' || left(k, 14) end,
          case when over ? 'noEmail' then null else k || '@example.org' end,
          coalesce((over ->> 'birth')::date, '2001-03-03'), coalesce((over ->> 'wave')::smallint, 2::smallint), true);
  return tests.uid(k);
end $$;
create function pg_temp.batch(p_wave int, p_filter jsonb default '{}', p_actor text default 'u-admin') returns text language sql as $$
  select format('select public.service_wave_claim_batch(%s::smallint, %L::uuid, %L::jsonb)', p_wave, tests.uid(p_actor), p_filter)
$$;
create function pg_temp.run(p_wave int, p_filter jsonb default '{}') returns jsonb language sql as $$
  select tests.rows_as('service', pg_temp.batch(p_wave, p_filter) || ' as r') -> 0 -> 'r'
$$;

alter table public.members disable trigger require_audit;
alter table public.member_private disable trigger require_audit;
-- wave 2 subjects
select pg_temp.person('ok-adult');
select pg_temp.person('ok-minor', '{"birth":"2010-06-06"}');
select pg_temp.person('no-email', '{"noEmail":true}');
select pg_temp.person('no-dem', '{"noDem":true}');
select pg_temp.person('already-invited');
select pg_temp.person('claimed');
insert into auth.users (id, email) values (tests.uid('claimed'), 'claimed-w@example.org');
insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg, member_type, status, chapter_id, is_fictional)
values (tests.uid('claimed'), 'claimed-w', 'Wave', 'Вълна', 'Claimed', 'Claimed', 'Wave Claimed', 'Вълна Claimed', 'active', 'active', 'c0a00000-0000-4000-8000-000000000001', true);
insert into public.member_private (user_id, email, phone, birth_date) values (tests.uid('claimed'), 'claimed-w@example.org', '+359000000810', '2001-03-03');
update public.person_records set claimed_user_id = tests.uid('claimed'), claimed_at = now() where id = tests.uid('claimed');
insert into public.invitations (token_hash, email, first_name, last_name, member_type, chapter_id, invited_by, inviter_name, expires_at, kind, person_id, dem_id, pre_approved)
values (sha256('prior'::bytea), 'already-invited@example.org', 'Wave', 'Invited', 'active', 'c0a00000-0000-4000-8000-000000000001', tests.uid('u-admin'), '{"en":"Admin","bg":"Админ"}'::jsonb, now() + interval '20 days', 'claim', tests.uid('already-invited'), 'DEM-W-already-invited', true);

create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create function pg_temp.audit_since(a text) returns int language sql as $$
  select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = a
$$;

-- person_set_wave ---------------------------------------------------------------------------------------------
select is(pg_temp.call('u-admin', format('public.person_set_wave(array[%L, %L]::uuid[], 3::smallint)', tests.uid('ok-adult'), tests.uid('no-email'))), '{"updated":2,"wave":3}'::jsonb, 'two people are assigned to wave 3');
select is((select rollout_wave from public.person_records where id = tests.uid('ok-adult')), 3::smallint, 'the wave is stored');
select is((select wave_assigned_by from public.person_records where id = tests.uid('ok-adult')), tests.uid('u-admin'), 'with the assigner');
select is(pg_temp.audit_since('wave.assigned'), 1, 'one audit row per call');
select is((select metadata from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'wave.assigned'), '{"count":2,"wave":3}'::jsonb, 'with counts only');
select is(pg_temp.call('u-admin', format('public.person_set_wave(array[%L, %L]::uuid[], 2::smallint)', tests.uid('ok-adult'), tests.uid('no-email'))), '{"updated":2,"wave":2}'::jsonb, 'back to wave 2');
select is(pg_temp.call('u-admin', format('public.person_set_wave(array[%L]::uuid[], null)', tests.uid('no-dem'))), '{"updated":1,"wave":null}'::jsonb, 'a null wave clears');
select is((select rollout_wave from public.person_records where id = tests.uid('no-dem')), null::smallint, 'and the wave is empty');
select is(pg_temp.call('u-admin', format('public.person_set_wave(array[%L]::uuid[], 2::smallint)', tests.uid('no-dem'))) ->> 'updated', '1', 'and set again');
select is(pg_temp.err('u-admin', format('select public.person_set_wave(array[%L, %L]::uuid[], 2::smallint)', tests.uid('ok-adult'), tests.uid('nobody'))), 'PT404|dbCore.errors.notFound', 'an unknown id refuses the whole call');
select is(pg_temp.err('u-admin', format('select public.person_set_wave(array[%L]::uuid[], 4::smallint)', tests.uid('ok-adult'))), 'PT422|dbCore.errors.invalidInput', 'wave 4 is refused');
select is(pg_temp.err('u-admin', 'select public.person_set_wave(array[]::uuid[], 2::smallint)'), 'PT422|dbCore.errors.invalidInput', 'an empty list is refused');
select is(pg_temp.err('u-admin', 'select public.person_set_wave((select array_agg(gen_random_uuid()) from generate_series(1, 201)), 2::smallint)'), 'PT422|dbCore.errors.invalidInput', 'more than 200 ids are refused');
select is(pg_temp.audit_since('wave.assigned'), 4, 'only the four successful calls are audited');

-- waves_list and wave_preview ---------------------------------------------------------------------------------------
select is((select array_agg(x ->> 'wave' order by x ->> 'wave') from jsonb_array_elements(pg_temp.call('u-admin', 'public.waves_list()')) x), array['1', '2', '3'], 'three waves are listed');
select is((select tests.keys(x) from jsonb_array_elements(pg_temp.call('u-admin', 'public.waves_list()')) x limit 1),
  array['claimedCount', 'invitedCount', 'label', 'openedAt', 'opensOn', 'peopleCount', 'status', 'wave'], 'a wave row has the listed keys');
create temp table prev as select pg_temp.call('u-admin', 'public.wave_preview(2::smallint)') as r;
select is((select tests.keys(r) from prev), array['alreadyClaimed', 'alreadyInvited', 'eligible', 'inWave', 'minorsAmongEligible', 'perChapter', 'wave', 'withoutDemId', 'withoutEmail'], 'the preview has counts only');
select is((select r ->> 'inWave' from prev), '6', 'six people are in wave 2');
select is((select r ->> 'eligible' from prev), '2', 'two are eligible (unclaimed, an e-mail, a DeM ID)');
select is((select r ->> 'withoutEmail' from prev), '1', 'one has no e-mail');
select is((select r ->> 'withoutDemId' from prev), '1', 'one has no DeM ID yet');
select is((select r ->> 'alreadyInvited' from prev), '1', 'one is already invited');
select is((select r ->> 'alreadyClaimed' from prev), '1', 'one has claimed');
select is((select r ->> 'minorsAmongEligible' from prev), '1', 'one eligible person is a minor');
select is((select r -> 'perChapter' -> 0 ->> 'eligible' from prev), '2', 'per chapter counts follow');
select is((select (r::text ~ '(example\.org|"W-|"Wave")') from prev), false, 'the preview names nobody');
select is(pg_temp.err('u-admin', 'select public.wave_preview(9::smallint)'), 'PT404|dbCore.errors.notFound', 'an unknown wave is not found');
select is(pg_temp.audit_since('wave.opened') + pg_temp.audit_since('wave.reminded'), 0, 'previews write nothing');

-- service_wave_claim_batch ------------------------------------------------------------------------------------------
create temp table b1 as select pg_temp.run(2) as r;
select is((select jsonb_array_length(r) from b1), 2, 'two links are sent: the adult and the minor');
select is((select array_agg(x ->> 'personId' order by x ->> 'personId') from b1, jsonb_array_elements(r) x), (select array_agg(tests.uid(k)::text order by tests.uid(k)::text) from unnest(array['ok-adult', 'ok-minor']) k), 'for the two eligible people only');
select is((select tests.keys(r -> 0) from b1), array['invitationId', 'personId', 'token'], 'each entry holds the invitation, the person and the token');
select is((select count(*)::int from public.invitations i join b1 on true, jsonb_array_elements(b1.r) x where i.token_hash = sha256(convert_to(x ->> 'token', 'utf8'))), 2, 'the tokens are stored as hashes of the returned tokens');
select is((select count(*)::int from public.invitations i join b1 on true, jsonb_array_elements(b1.r) x where i.token_hash::text like '%' || encode(convert_to(x ->> 'token', 'utf8'), 'hex') || '%'), 0, 'no raw token is stored');
select is((select i.kind || '/' || i.pre_approved::text || '/' || i.status from public.invitations i where i.person_id = tests.uid('ok-adult') and i.status = 'pending'), 'claim/true/pending', 'the adult''s invitation is a pre-approved claim');
select is((select i.kind || '/' || i.pre_approved::text from public.invitations i where i.person_id = tests.uid('ok-minor')), 'claim/false', 'the minor''s invitation is not pre-approved');
select is((select i.expires_at from public.invitations i where i.person_id = tests.uid('ok-adult') and i.status = 'pending'), internal.now() + interval '30 days', 'it expires in 30 days');
select is((select i.invited_by from public.invitations i where i.person_id = tests.uid('ok-adult')), tests.uid('u-admin'), 'invited by the actor');
select is((select claim_send_count::text || '/' || (claim_sent_at is not null)::text from public.person_records where id = tests.uid('ok-adult')), '1/true', 'the record counts one send');
select is((select status from public.rollout_waves where wave = 2), 'open', 'the wave is open');
select is(pg_temp.audit_since('wave.opened'), 1, 'one wave.opened row per call');
select is((select metadata from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'wave.opened'), '{"count":2,"wave":2}'::jsonb, 'with counts only');
select is(jsonb_array_length(pg_temp.run(2)), 0, 'a second call sends nothing: people are already invited, claimed or not eligible');
select is((select count(*)::int from public.invitations where person_id in (select id from public.person_records where rollout_wave = 2) and status = 'pending' and kind = 'claim'), 3, 'one pending claim invitation per person');
select throws_ok(format($$ insert into public.invitations (token_hash, email, first_name, last_name, member_type, chapter_id, invited_by, inviter_name, expires_at, kind, person_id)
  values (sha256('x2'::bytea), 'other@example.org', 'W', 'W', 'active', 'c0a00000-0000-4000-8000-000000000001', %L, '{"en":"A","bg":"А"}'::jsonb, now() + interval '1 day', 'claim', %L) $$,
  tests.uid('u-admin'), tests.uid('ok-adult')), '23505', null, 'a second pending claim invitation for one person is refused by the index');
select is(pg_temp.err('service', pg_temp.batch(2, '{}', 'u-officer')), 'PT403|dbCore.errors.forbidden', 'a non-sysadmin actor is refused');
select is(pg_temp.err('service', pg_temp.batch(2, '{"personIds":["a","b"]}')), 'PT422|dbCore.errors.invalidInput', 'a malformed person id is refused');
select is(pg_temp.err('service', pg_temp.batch(2, jsonb_build_object('personIds', (select jsonb_agg(gen_random_uuid()) from generate_series(1, 6))))), 'PT422|dbCore.errors.invalidInput', 'more than five named people are refused');
select is(pg_temp.err('service', pg_temp.batch(9)), 'PT404|dbCore.errors.notFound', 'an unknown wave is refused');

-- reminders: the token rotates, not before 7 days, at most three
create temp table old_hash as select token_hash from public.invitations where person_id = tests.uid('ok-adult') and status = 'pending';
select is(pg_temp.err('service', pg_temp.batch(2, '{"reminder":true}')), 'no error', 'a reminder call right away is accepted but sends nothing');
select is(pg_temp.audit_since('wave.reminded'), 1, 'and writes a wave.reminded row');
select is(pg_temp.err('service', pg_temp.batch(2, jsonb_build_object('reminder', true, 'personIds', jsonb_build_array(tests.uid('ok-adult'))))), 'PT409|peopleDb.errors.reminderTooSoon', 'a named reminder within 7 days is refused');
select is((select token_hash from public.invitations where person_id = tests.uid('ok-adult') and status = 'pending'), (select token_hash from old_hash), 'and the token did not change');
select tests.set_now('2026-12-30 09:00:00+00');
create temp table r1 as select pg_temp.run(2, jsonb_build_object('reminder', true, 'personIds', jsonb_build_array(tests.uid('ok-adult')))) as r;
select is((select jsonb_array_length(r) from r1), 1, 'after 8 days a reminder is sent');
select isnt((select token_hash from public.invitations where person_id = tests.uid('ok-adult') and status = 'pending'), (select token_hash from old_hash), 'the token rotated');
select is((select count(*)::int from public.invitations i join r1 on true, jsonb_array_elements(r1.r) x where i.token_hash = sha256(convert_to(x ->> 'token', 'utf8')) and i.status = 'pending'), 1, 'the new token is the pending one');
select is((select count(*)::int from public.invitations where person_id = tests.uid('ok-adult')), 1, 'still one invitation row for the person');
select tests.set_now('2027-01-07 09:00:00+00');
select is(jsonb_array_length(pg_temp.run(2, jsonb_build_object('reminder', true, 'personIds', jsonb_build_array(tests.uid('ok-adult'))))), 1, 'the second reminder is sent');
select tests.set_now('2027-01-15 09:00:00+00');
select is(jsonb_array_length(pg_temp.run(2, jsonb_build_object('reminder', true, 'personIds', jsonb_build_array(tests.uid('ok-adult'))))), 1, 'the third reminder is sent');
select tests.set_now('2027-01-23 09:00:00+00');
select is(pg_temp.err('service', pg_temp.batch(2, jsonb_build_object('reminder', true, 'personIds', jsonb_build_array(tests.uid('ok-adult'))))), 'PT409|peopleDb.errors.reminderLimit', 'a fourth reminder is refused');
select is((select claim_send_count from public.person_records where id = tests.uid('ok-adult')), 4::smallint, 'the record counts the first send and three reminders');
select tests.set_now('2026-12-22 09:00:00+00');

-- the cap of 100 per call
insert into public.person_records (import_key, first_name_en, last_name_en, member_type, chapter_id, source, dem_id, email, birth_date, rollout_wave, is_fictional)
select 'cap-' || g, 'Cap', 'P' || g, 'active', 'c0a00000-0000-4000-8000-000000000002', 'manual', 'DEM-C-' || g, 'cap' || g || '@example.org', '2001-01-01', 3, true from generate_series(1, 105) g;
select is(jsonb_array_length(pg_temp.run(3)), 100, 'at most 100 links per call');
select is(jsonb_array_length(pg_temp.run(3)), 5, 'the next call sends the remaining five');
select is(jsonb_array_length(pg_temp.run(3)), 0, 'and the third sends none');

-- closing
select is(pg_temp.call('u-admin', 'public.wave_close(2::smallint)'), '{"wave":2,"status":"closed"}'::jsonb, 'a wave closes');
select is(pg_temp.audit_since('wave.closed'), 1, 'and is audited once');
select is(pg_temp.err('u-admin', 'select public.wave_close(2::smallint)'), 'PT409|peopleDb.errors.waveClosed', 'a closed wave cannot be closed again');
select is(pg_temp.err('service', pg_temp.batch(2)), 'PT409|peopleDb.errors.waveClosed', 'a closed wave sends nothing');
select is(pg_temp.err('service', pg_temp.batch(1, '{"reminder":true}')), 'PT409|peopleDb.errors.waveNotOpen', 'a reminder needs an open wave');

select * from finish();
rollback;
