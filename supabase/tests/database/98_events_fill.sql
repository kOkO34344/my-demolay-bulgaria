-- M2i.1: fill_event_details and dismiss_event_placeholder: the first to save wins, the second is told when (never by whom).
begin;
select plan(44);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.inp(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object('bg', jsonb_build_object('title', 'Попълнено събитие', 'summary', 'Кратко', 'description', 'Описание')),
    'category', 'social', 'startsAt', '2026-07-03T15:00:00.000Z', 'endsAt', '2026-07-03T17:00:00.000Z',
    'location', jsonb_build_object('name', jsonb_build_object('en', '', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null)) || over
$$;
create function pg_temp.ph(n int) returns text language sql as $$ select 'f2000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function pg_temp.fill(p text, n int, rev int, over jsonb default '{}') returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.fill_event_details(%L, %L::jsonb, %s) as e', pg_temp.ph(n), pg_temp.inp(over), rev)) -> 0 -> 'e'
$$;
-- runs as the persona; returns sqlstate|message|detail, or 'no error'
create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare v_state text; v_msg text; v_detail text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
    perform tests.reset();
    return v_state || '|' || v_msg || '|' || coalesce(v_detail, '');
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.denied(p text, q text) returns boolean language sql as $$
  select split_part(pg_temp.err(p, q), '|', 1) in ('PT403', 'PT404', '42501')
$$;
create function pg_temp.commit_check(p text, q text) returns text language plpgsql as $$
begin
  perform tests.as_user(p);
  execute q;
  perform tests.reset();
  set constraints all immediate;
  set constraints all deferred;
  return 'ok';
exception when others then
  perform tests.reset();
  set constraints all deferred;
  return sqlerrm;
end $$;

-- placeholders (the import path is a later item): n 1-6 and 9 ch-1, 7 national, 8 ch-2; inserted with the guard off, then on again
alter table public.events disable trigger require_audit;
insert into public.events (id, status, scope, chapter_id, category, title_bg, starts_at, ends_at, organizer_id, created_by, participant_visibility, published_at, needs_details, date_precision)
select pg_temp.ph(n)::uuid, 'published', case when n = 7 then 'national' else 'chapter' end,
       case when n = 7 then null when n = 8 then 'c0a00000-0000-4000-8000-000000000002'::uuid else 'c0a00000-0000-4000-8000-000000000001'::uuid end,
       'meeting', '[ЗА ПОПЪЛВАНЕ] Среща с ' || n, '2026-07-01 15:00+00'::timestamptz + n * interval '1 day', '2026-07-01 18:00+00'::timestamptz + n * interval '1 day',
       tests.uid('u-s01'), tests.uid('u-s01'), 'members', '2026-05-01 10:00+00', true, 'month'
  from generate_series(1, 9) n;
alter table public.events enable trigger require_audit;
create temp table mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create temp table notif as select count(*)::int as n from public.notifications;

-- the commit-time guard accepts a fill and a dismissal (placeholders 6 and 5, before any direct edit below)
select is(pg_temp.commit_check('u-officer', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(6), pg_temp.inp())), 'ok', 'the commit-time guard accepts fill_event_details');
select is(pg_temp.commit_check('u-s12', format('select public.dismiss_event_placeholder(%L, %L, 1)', pg_temp.ph(5), 'Does not exist')), 'ok', 'the commit-time guard accepts dismiss_event_placeholder');

-- ---- the first to save wins -----------------------------------------------------------------------------
create temp table f1 as select pg_temp.fill('u-officer', 1, 1) as e;
select is((select e ->> 'needsDetails' from f1) || '|' || (select e ->> 'revision' from f1), 'false|2', 'the Secretary fills the placeholder; the flag clears and the revision moves');
select is((select e #>> '{translations,bg,title}' from f1), 'Попълнено събитие', 'the new text is saved');
select is((select date_precision from public.events where id = pg_temp.ph(1)::uuid), 'exact', 'the dates are now exact');
select is((select count(*)::int from public.event_fills where event_id = pg_temp.ph(1)::uuid and kind = 'filled' and filled_by = tests.uid('u-officer')), 1, 'one event_fills row, with the filler');
select is((select count(*)::int from public.audit_log where seq > (select seq from mark) and action = 'event.details_filled' and entity_id = pg_temp.ph(1)), 1, 'one event.details_filled audit row');
select is((select tests.keys(metadata) from public.audit_log where action = 'event.details_filled' and entity_id = pg_temp.ph(1)), array['chapterId', 'eventId'], 'the audit metadata is ids only');

create temp table second as select pg_temp.err('u-s12', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(1), pg_temp.inp())) as r;
select is((select split_part(r, '|', 1) || '|' || split_part(r, '|', 2) from second), 'PT409|eventsOpenDb.errors.alreadyFilled', 'the Chairman saving second is told it was already filled');
select is((select (split_part(r, '|', 3)::jsonb) ->> 'filledAt' from second), '2026-06-01T09:00:00.000Z', 'the second editor gets the time');
select is((select tests.keys(split_part(r, '|', 3)::jsonb) from second), array['filledAt'], 'and nothing else: no name, no id');
select is((select count(*)::int from public.event_fills where event_id = pg_temp.ph(1)::uuid), 1, 'two saves leave exactly one event_fills row');
select is((select count(*)::int from public.notifications), (select n from notif), 'filling notifies nobody');
select is(split_part(pg_temp.err('u-s12', format('select public.dismiss_event_placeholder(%L, %L, 2)', pg_temp.ph(1), 'late')), '|', 2), 'eventsOpenDb.errors.alreadyFilled', 'a filled event cannot be dismissed');

-- ---- stale revision, validation, ignored fields -----------------------------------------------------------------
update public.events set title_bg = '[ЗА ПОПЪЛВАНЕ] Среща с 2 (променена)' where id = pg_temp.ph(2)::uuid;
select is(split_part(pg_temp.err('u-s01', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(2), pg_temp.inp())), '|', 2), 'eventsOpenDb.errors.changedMeanwhile', 'a stale revision gets changedMeanwhile');
select is((select needs_details from public.events where id = pg_temp.ph(2)::uuid), true, 'and nothing was written');
select is(split_part(pg_temp.err('u-s01', format('select public.fill_event_details(%L, %L::jsonb, null)', pg_temp.ph(2), pg_temp.inp())), '|', 2), 'eventsOpenDb.errors.changedMeanwhile', 'no expected revision is a conflict too');
select is(split_part(pg_temp.err('u-s01', format('select public.fill_event_details(%L, %L::jsonb, 2)', pg_temp.ph(2), pg_temp.inp('{"translations":{"bg":{"title":"","summary":"","description":""}}}'))), '|', 2), 'messages.validation.titleInOneLanguage', 'a title in one language is required');
select is(split_part(pg_temp.err('u-s01', format('select public.fill_event_details(%L, %L::jsonb, 2)', pg_temp.ph(2), pg_temp.inp('{"endsAt":"2026-07-03T14:00:00.000Z"}'))), '|', 2), 'validation.endBeforeStart', 'the end must be after the start');
select is(split_part(pg_temp.err('u-s01', format('select public.fill_event_details(%L, %L::jsonb, 2)', pg_temp.ph(2), pg_temp.inp('{"location":{"name":{"en":"","bg":"x"},"address":{"en":"","bg":""},"online":false,"url":"http://x.example/p"}}'))), '|', 2), 'validation.invalidUrl', 'a link must be https');
create temp table f2 as select pg_temp.fill('u-s01', 2, 2, '{"scope":"national","chapterId":"c0a00000-0000-4000-8000-000000000002","status":"draft","capacity":3,"organizerId":null}') as e;
select is((select (e ->> 'scope') || '|' || (e ->> 'chapterId') || '|' || (e ->> 'status') from f2), 'chapter|c0a00000-0000-4000-8000-000000000001|published', 'scope, chapter and status are not taken from the input');
select is((select capacity from public.events where id = pg_temp.ph(2)::uuid), null, 'the capacity is not taken from the input either');



-- replay by request id returns the event and writes nothing more
create temp table f3 as select tests.rows_as('u-officer', format('select public.fill_event_details(%L, %L::jsonb, 1, %L) as e', pg_temp.ph(9), pg_temp.inp(), 'b0000000-0000-4000-8000-000000000001')) -> 0 -> 'e' as e;
select is(tests.rows_as('u-officer', format('select public.fill_event_details(%L, %L::jsonb, 1, %L) as e', pg_temp.ph(9), pg_temp.inp(), 'b0000000-0000-4000-8000-000000000001')) -> 0 -> 'e' ->> 'id', pg_temp.ph(9), 'a replay by request id returns the event');
select is((select count(*)::int from public.audit_log where action = 'event.details_filled' and entity_id = pg_temp.ph(9)), 1, 'the replay wrote no second audit row');

-- ---- who may fill ----------------------------------------------------------------------------------------------
select ok(pg_temp.denied('u-member', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(4), pg_temp.inp())), 'a member cannot fill');
select ok(pg_temp.denied('u-parent', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(4), pg_temp.inp())), 'a parent cannot fill');
select ok(pg_temp.denied('u-s02', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(4), pg_temp.inp())), 'the Senior Councillor cannot fill');
select ok(pg_temp.denied('u-p01', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(4), pg_temp.inp())), 'an officer of another chapter cannot fill');
select ok(pg_temp.denied('x-locked-suspended', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(4), pg_temp.inp())), 'a suspended officer cannot fill');
select ok(pg_temp.denied('anon', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(4), pg_temp.inp())), 'anon cannot fill');
select ok(pg_temp.denied('u-officer', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(7), pg_temp.inp())), 'a chapter officer cannot fill a national placeholder');
select is(pg_temp.fill('x-nat-officer', 7, 1) ->> 'needsDetails', 'false', 'the National Secretary fills a national placeholder');
select is(pg_temp.fill('u-s12', 4, 1) ->> 'needsDetails', 'false', 'the Chairman fills a placeholder of the chapter');
select is(pg_temp.fill('u-s01', 3, 1) ->> 'needsDetails', 'false', 'the Master Councillor fills a placeholder of the chapter');

-- ---- dismissing ------------------------------------------------------------------------------------------------
select is(split_part(pg_temp.err('u-officer', format('select public.dismiss_event_placeholder(%L, %L, 1)', pg_temp.ph(8), 'No such event')), '|', 1), 'PT404', 'a Secretary of ch-1 cannot see (or dismiss) a placeholder of ch-2');
select is(split_part(pg_temp.err('u-p03', format('select public.dismiss_event_placeholder(%L, %L, 1)', pg_temp.ph(8), '   ')), '|', 2), 'validation.required', 'dismissing needs a reason');
select is(split_part(pg_temp.err('u-p03', format('select public.dismiss_event_placeholder(%L, %L, 1)', pg_temp.ph(8), repeat('x', 501))), '|', 2), 'validation.tooLong', 'a reason is at most 500 characters');
select ok(pg_temp.denied('u-member', format('select public.dismiss_event_placeholder(%L, %L, 1)', pg_temp.ph(8), 'x')), 'a member cannot dismiss');
select is(tests.rows_as('u-p03', format('select public.dismiss_event_placeholder(%L, %L, 1) as e', pg_temp.ph(8), 'This meeting does not exist')) -> 0 -> 'e' ->> 'status', 'cancelled', 'the Secretary dismisses a placeholder');
select is((select needs_details::text || '|' || cancelled_reason from public.events where id = pg_temp.ph(8)::uuid), 'false|This meeting does not exist', 'the flag is cleared and the reason kept');
select is((select kind from public.event_fills where event_id = pg_temp.ph(8)::uuid), 'dismissed', 'event_fills says dismissed');
select is((select count(*)::int from public.audit_log where action = 'event.placeholder_dismissed' and entity_id = pg_temp.ph(8)), 1, 'one audit row for the dismissal');
select is(split_part(pg_temp.err('u-p01', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(8), pg_temp.inp())), '|', 2), 'eventsOpenDb.errors.alreadyFilled', 'a dismissed placeholder cannot be filled afterwards');
select ok(tests.throws_code('u-member', 'select * from public.event_fills', '42501'), 'event_fills stays unreadable for members');
select finish();
rollback;
