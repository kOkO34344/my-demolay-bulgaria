-- Obligatory-day tag on events: the column and its check, create and update (round trip, clear with null,
-- keep when absent, unknown value), the `fields` audit metadata, no notification for a tag-only change,
-- the new default participant visibility, and the key in event_json.
begin;
select plan(29);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.inp(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', 'Day tag test event', 'summary', 'A summary.', 'description', 'A description.'),
      'bg', jsonb_build_object('title', 'Тестово събитие', 'summary', 'Резюме.', 'description', 'Описание.')),
    'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'meeting',
    'startsAt', '2026-07-01T15:00:00.000Z', 'endsAt', '2026-07-01T17:00:00.000Z',
    'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'),
                                   'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
    'capacity', 20, 'registrationDeadline', null, 'participantVisibility', 'organizers') || over
$$;
create function pg_temp.ev(n int) returns text language sql as $$ select 'e2000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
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
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.upd(id text, over jsonb) returns jsonb language sql as $$
  select pg_temp.call('u-s12', format('public.update_event(%L, %L::jsonb)', id, pg_temp.inp(over)))
$$;

-- the column and its check
select is((select data_type || '/' || is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'obligatory_day'), 'text/YES', 'obligatory_day is a nullable text column');
select throws_ok(format('update public.events set obligatory_day = ''birthday'' where id = %L', pg_temp.ev(1)), '23514', null, 'the check rejects an unknown day');
select is((select count(*)::int from pg_indexes where tablename = 'events' and indexname = 'events_obligatory_day_idx' and indexdef like '%WHERE (obligatory_day IS NOT NULL)%'), 1, 'the partial index exists');
select is((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'participant_visibility'), '''members''::text', 'the participant list defaults to members');

-- the default on a direct insert
alter table public.events disable trigger require_audit;
insert into public.events (status, scope, chapter_id, category, title_en, starts_at, ends_at, organizer_id, created_by, published_at)
values ('published', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'meeting', 'Direct insert', '2026-07-02T10:00:00Z', '2026-07-02T11:00:00Z',
        tests.uid('u-s12'), tests.uid('u-s12'), '2026-06-01T09:00:00Z');
select is((select participant_visibility from public.events where title_en = 'Direct insert'), 'members', 'a direct insert gets the members default');
select is((select obligatory_day from public.events where title_en = 'Direct insert'), null, 'and no day');
alter table public.events enable trigger require_audit;

-- seed tags (96_event_days.sql)
select is((select array_agg(obligatory_day order by obligatory_day) from public.events where obligatory_day is not null), array['comfort', 'parents', 'patriots'], 'the seed tags three events');
select is((select obligatory_day from public.events where id = pg_temp.ev(3)::uuid), 'comfort', 'Day of Comfort carries comfort');

-- create: absent means none, a value is stored and echoed
create temp table c_none as select pg_temp.call('u-s12', format('public.create_event(%L::jsonb, false)', pg_temp.inp())) as e;
select is((select e -> 'obligatoryDay' from c_none), 'null'::jsonb, 'create without the key stores no day');
create temp table c_day as select pg_temp.call('u-s12', format('public.create_event(%L::jsonb, false)', pg_temp.inp('{"obligatoryDay":"educational"}'))) as e;
select is((select e ->> 'obligatoryDay' from c_day), 'educational', 'create with a day echoes it');
select is((select obligatory_day from public.events where id = (select (e ->> 'id')::uuid from c_day)), 'educational', 'and stores it');
select is(pg_temp.err('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"obligatoryDay":"birthday"}'))), 'PT422|validation.selectOption|{"obligatoryDay": "validation.selectOption"}', 'an unknown day is a validation error on the field');
select is(pg_temp.err('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"obligatoryDay":7}'))), 'PT422|validation.selectOption|{"obligatoryDay": "validation.selectOption"}', 'so is a non-string');
select is(pg_temp.call('u-s12', format('public.create_event(%L::jsonb, false)', pg_temp.inp('{"obligatoryDay":null}'))) -> 'obligatoryDay', 'null'::jsonb, 'JSON null on create means no day');

-- update: round trip, keep when absent, clear with null
create temp table t as select (e ->> 'id')::text as id from c_none;
select is(pg_temp.upd((select id from t), '{"obligatoryDay":"frank_land"}') ->> 'obligatoryDay', 'frank_land', 'update sets the day');
select is((select (metadata -> 'fields') from public.audit_log where entity_id = (select id from t) and action = 'event.updated' order by seq desc limit 1), '["obligatoryDay"]'::jsonb, 'the audit fields name obligatoryDay');
select is(pg_temp.upd((select id from t), '{}') ->> 'obligatoryDay', 'frank_land', 'update without the key keeps the day');
select is((select (metadata -> 'fields') from public.audit_log where entity_id = (select id from t) and action = 'event.updated' order by seq desc limit 1), '[]'::jsonb, 'and does not list it as changed');
select is(pg_temp.upd((select id from t), '{"obligatoryDay":"frank_land"}') ->> 'obligatoryDay', 'frank_land', 'setting the same day again is fine');
select is((select (metadata -> 'fields') from public.audit_log where entity_id = (select id from t) and action = 'event.updated' order by seq desc limit 1), '[]'::jsonb, 'and is not a change');
select is(pg_temp.upd((select id from t), '{"obligatoryDay":null}') -> 'obligatoryDay', 'null'::jsonb, 'JSON null clears the day');
select is((select (metadata -> 'fields') from public.audit_log where entity_id = (select id from t) and action = 'event.updated' order by seq desc limit 1), '["obligatoryDay"]'::jsonb, 'clearing is a change');
select is(pg_temp.err('u-s12', format('select public.update_event(%L, %L::jsonb)', (select id from t), pg_temp.inp('{"obligatoryDay":"x"}'))), 'PT422|validation.selectOption|{"obligatoryDay": "validation.selectOption"}', 'update with an unknown day is a validation error');
select is((select obligatory_day from public.events where id = (select id from t)::uuid), null, 'a failed update leaves the day untouched');

-- no notification for a tag-only change of a published event
select pg_temp.call('u-s12', format('public.rsvp_set(%L, ''going'')', pg_temp.ev(2)));
select is((select count(*)::int from public.notifications where link ->> 'entityId' = pg_temp.ev(2)), 0, 'no notification exists for event 2 yet');
select pg_temp.call('u-s12', format('public.update_event(%L, %L::jsonb)', pg_temp.ev(2), (select (e) from (select jsonb_build_object(
  'translations', (select jsonb_object_agg(l, jsonb_build_object('title', case l when 'en' then title_en else title_bg end,
      'summary', case l when 'en' then summary_en else summary_bg end, 'description', case l when 'en' then description_en else description_bg end))
      from public.events, unnest(array['en', 'bg']) l where id = pg_temp.ev(2)::uuid),
  'scope', scope, 'chapterId', chapter_id, 'category', category, 'startsAt', internal.iso(starts_at), 'endsAt', internal.iso(ends_at),
  'registrationDeadline', internal.iso(registration_deadline),
  'location', jsonb_build_object('name', internal.loc(location_name_en, location_name_bg), 'address', internal.loc(address_en, address_bg), 'online', online, 'url', location_url),
  'capacity', capacity, 'participantVisibility', participant_visibility, 'obligatoryDay', 'devotional') e
  from public.events where id = pg_temp.ev(2)::uuid) x)));
select is((select obligatory_day from public.events where id = pg_temp.ev(2)::uuid), 'devotional', 'a published event takes the tag');
select is((select count(*)::int from public.notifications where link ->> 'entityId' = pg_temp.ev(2) and title ->> 'key' like 'messages.notifications.eventUpdated%'), 0, 'and a tag-only change notifies nobody');

-- the key in event_json (read side)
select ok(pg_temp.call('u-member', format('public.get_event(%L)', pg_temp.ev(3))) ? 'obligatoryDay', 'get_event carries obligatoryDay');
select is(pg_temp.call('u-member', format('public.get_event(%L)', pg_temp.ev(3))) ->> 'obligatoryDay', 'comfort', 'with the stored day');

select * from finish();
rollback;
