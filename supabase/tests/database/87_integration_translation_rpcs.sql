-- Integration (M3.7), translation RPCs: list_translation_tasks, update_translation and
-- mark_translation_reviewed against the fixtures of seeds/90_integration.sql (ids 90000000-...-00NN):
-- anon and permission denials, the queue and its filters, the state rules, four-eyes, field validation,
-- request-id replay, the audit rows and the absence of notifications.
begin;
select plan(165);

select tests.set_now('2026-05-30T00:00:00Z');
select tests.integration_fixtures();
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.u(n int) returns text language sql as $$
  select '90000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0')
$$;
-- the text of a call
create function pg_temp.upd(p_type text, n int, p_locale text, p_fields text, p_state text default null, p_rid text default null) returns text language sql as $$
  select format('select public.update_translation(%L, %L, %L, %L::jsonb, %L, %L)', p_type, pg_temp.u(n), p_locale, p_fields, p_state, p_rid)
$$;
create function pg_temp.mk(p_type text, n int, p_locale text, p_rid text default null) returns text language sql as $$
  select format('select public.mark_translation_reviewed(%L, %L, %L, %L)', p_type, pg_temp.u(n), p_locale, p_rid)
$$;
-- field sets of every type (tag makes the text unique)
create function pg_temp.fa(p_tag text) returns text language sql as $$
  select format('{"title":"Title %1$s","summary":"Summary %1$s","body":"Body %1$s"}', p_tag)
$$;
create function pg_temp.fe(p_tag text) returns text language sql as $$
  select format('{"title":"Title %1$s","summary":"Summary %1$s","description":"Description %1$s"}', p_tag)
$$;
create function pg_temp.fr(p_tag text) returns text language sql as $$
  select format('{"title":"Title %1$s","description":"Description %1$s"}', p_tag)
$$;
-- sqlstate|message|detail|hint of the statement run as a persona, or 'ok'
create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare
  s text; m text; d text; h text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics s = returned_sqlstate, m = message_text, d = pg_exception_detail, h = pg_exception_hint;
    perform tests.reset();
    return concat_ws('|', s, m, nullif(d, ''), nullif(h, ''));
  end;
  perform tests.reset();
  return 'ok';
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select (%s) as r', q)) -> 0 -> 'r'
$$;
create function pg_temp.ids(j jsonb) returns text[] language sql as $$
  select coalesce(array_agg(right(i ->> 'entityId', 2) order by o), '{}') from jsonb_array_elements(j -> 'items') with ordinality t(i, o)
$$;
create function pg_temp.sids(j jsonb) returns text[] language sql as $$
  select coalesce(array_agg(right(i ->> 'entityId', 2) order by i ->> 'entityId'), '{}') from jsonb_array_elements(j -> 'items') i
$$;
create temp table mk (s bigint);
insert into mk select coalesce(max(seq), 0) from public.audit_log;
create function pg_temp.mark() returns void language sql as $$ update mk set s = (select coalesce(max(seq), 0) from public.audit_log) $$;
create function pg_temp.new_rows(p_action text default null) returns int language sql as $$
  select count(*)::int from public.audit_log where seq > (select s from mk) and (p_action is null or action = p_action)
$$;
create temp table notif0 as select count(*) as n from public.notifications;

-- ---- anon -------------------------------------------------------------------------------------------------------------------
select ok(tests.throws_code('anon', $$ select public.list_translation_tasks('{}') $$, '42501'), 'anon cannot call list_translation_tasks');
select ok(tests.throws_code('anon', pg_temp.upd('event', 11, 'bg', pg_temp.fe('x')), '42501'), 'anon cannot call update_translation');
select ok(tests.throws_code('anon', pg_temp.mk('event', 11, 'bg'), '42501'), 'anon cannot call mark_translation_reviewed');
select ok(tests.throws_code('anon', 'select public.chapter_summaries()', '42501'), 'anon cannot call chapter_summaries');
select ok(tests.throws_code('anon', 'select * from public.translation_reviews_v', '42501'), 'anon cannot read translation_reviews_v');
select ok(tests.throws_code('anon', 'select * from public.translation_reviews', '42501'), 'anon cannot read translation_reviews');
select ok(not tests.throws_code('u-s12', 'select entity_type, entity_id, locale, state, updated_at, reviewed_by, reviewed_at from public.translation_reviews', '42501'), 'a holder reads the granted columns of the ledger');
select ok(tests.throws_code('u-s12', 'select last_editor from public.translation_reviews', '42501'), 'last_editor is not granted');
select ok(tests.throws_code('u-admin', 'insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values (''event'', gen_random_uuid(), ''en'', ''missing'', now())', '42501'), 'nobody writes the ledger directly');

-- ---- no translation permission ------------------------------------------------------------------------------------------------
select is(pg_temp.err('u-member', $$ select public.list_translation_tasks('{}') $$), 'PT403|integration.errors.forbidden|permission_denied', 'u-member: the queue is refused');
select is(pg_temp.err('u-s05', $$ select public.list_translation_tasks('{}') $$), 'PT403|integration.errors.forbidden|permission_denied', 'u-s05: the queue is refused');
select is(pg_temp.err('u-par1', $$ select public.list_translation_tasks('{}') $$), 'PT403|integration.errors.forbidden|permission_denied', 'u-par1: the queue is refused');
select is(pg_temp.err('u-treasurer', $$ select public.list_translation_tasks('{}') $$), 'PT403|integration.errors.forbidden|permission_denied', 'u-treasurer: the queue is refused');
select is(pg_temp.err('u-member', pg_temp.upd('event', 11, 'bg', pg_temp.fe('x'))), 'PT403|integration.errors.forbidden|permission_denied', 'u-member: a visible event gives PT403 on update');
select is(pg_temp.err('u-s05', pg_temp.upd('event', 11, 'bg', pg_temp.fe('x'))), 'PT403|integration.errors.forbidden|permission_denied', 'u-s05: a visible event gives PT403 on update');
select is(pg_temp.err('u-treasurer', pg_temp.upd('event', 11, 'bg', pg_temp.fe('x'))), 'PT403|integration.errors.forbidden|permission_denied', 'u-treasurer: a visible event gives PT403 on update');
select is(pg_temp.err('u-member', pg_temp.mk('event', 11, 'bg')), 'PT403|integration.errors.forbidden|permission_denied', 'u-member: a visible event gives PT403 on mark');
select is(pg_temp.err('u-member', pg_temp.upd('resource', 22, 'bg', pg_temp.fr('x'))), 'PT404|integration.errors.notFound', 'u-member: a chapter 2 resource gives PT404');
select is(pg_temp.err('u-member', pg_temp.upd('announcement', 2, 'bg', pg_temp.fa('x'))), 'PT404|integration.errors.notFound', 'u-member: a draft of another author gives PT404');
select is(pg_temp.err('u-member', pg_temp.upd('announcement', 2, 'bg', pg_temp.fa('x'))),
          pg_temp.err('u-member', format('select public.update_translation(''announcement'', %L, ''bg'', %L::jsonb)', gen_random_uuid(), pg_temp.fa('x'))), 'a hidden item and a missing id answer the same');
select is(pg_temp.err('u-member', pg_temp.mk('resource', 22, 'bg')), 'PT404|integration.errors.notFound', 'u-member: mark on a chapter 2 resource gives PT404');
select is(pg_temp.err('u-par1', pg_temp.mk('announcement', 2, 'bg')), 'PT404|integration.errors.notFound', 'u-par1: mark on a draft gives PT404');
select is(jsonb_array_length(tests.rows_as('u-member', 'select * from public.translation_reviews_v')), 0, 'u-member sees no ledger row');
select is(jsonb_array_length(tests.rows_as('u-s05', 'select * from public.translation_reviews_v')), 0, 'u-s05 sees no ledger row');
select is(jsonb_array_length(tests.rows_as('u-par1', 'select * from public.translation_reviews_v')), 0, 'u-par1 sees no ledger row');
select is(jsonb_array_length(tests.rows_as('u-treasurer', 'select * from public.translation_reviews_v')), 0, 'u-treasurer sees no ledger row');

-- ---- locked and inactive accounts, role holders among them ---------------------------------------------------------------------------
select is((select count(*)::int from unnest(array['u-s10', 'u-s11', 'x-expelled', 'x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p
            where pg_temp.err(p, $$ select public.list_translation_tasks('{}') $$) <> 'PT403|integration.errors.forbidden|account_inactive'), 0, 'inactive accounts: the queue gives PT403 account_inactive');
select is((select count(*)::int from unnest(array['u-s10', 'u-s11', 'x-expelled', 'x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p
            where pg_temp.err(p, pg_temp.upd('event', 11, 'bg', pg_temp.fe('x'))) <> 'PT403|integration.errors.forbidden|account_inactive'), 0, 'inactive accounts: update gives PT403 account_inactive');
select is((select count(*)::int from unnest(array['u-s10', 'u-s11', 'x-expelled', 'x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p
            where pg_temp.err(p, pg_temp.mk('event', 11, 'bg')) <> 'PT403|integration.errors.forbidden|account_inactive'), 0, 'inactive accounts: mark gives PT403 account_inactive');
select is((select count(*)::int from unnest(array['u-s10', 'u-s11', 'x-expelled', 'x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p
            where pg_temp.err(p, 'select public.chapter_summaries()') <> 'PT403|integration.errors.forbidden|account_inactive'), 0, 'inactive accounts: chapter_summaries gives PT403 account_inactive');
select is((select count(*)::int from unnest(array['u-s10', 'u-s11', 'x-expelled', 'x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p
            where jsonb_array_length(tests.rows_as(p, 'select * from public.translation_reviews_v')) <> 0), 0, 'inactive accounts read no ledger row');

-- ---- the queue of a chapter secretary: ordered, scoped, no frozen items --------------------------------------------------------------
select is(pg_temp.ids(pg_temp.call('u-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000"}') $$)),
  array['02', '21', '11', '01'], 'u-officer: missing first, then needs_review by updated_at descending; no ch-2, national, multi or frozen item');
select is(pg_temp.ids(pg_temp.call('u-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)),
  array['02', '21', '11', '01', '05'], 'u-officer: state all adds the fully reviewed ch-1 post last');
select is((pg_temp.call('u-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$) ->> 'total')::int, 5, 'the total counts the visible queue');
select is(tests.keys(pg_temp.call('u-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000"}') $$) -> 'items' -> 0),
  array['chapterId', 'entityId', 'entityType', 'id', 'locales', 'sourceLocale', 'title', 'updatedAt'], 'a queue item has the TranslationTask keys');
select is(pg_temp.call('u-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000"}') $$) -> 'items' -> 0 ->> 'id', 'announcement:' || pg_temp.u(2), 'the item id is entityType:entityId');
select is(pg_temp.call('u-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000"}') $$) -> 'items' -> 0 -> 'locales', '{"en":"reviewed","bg":"missing"}'::jsonb, 'the locales are the owners'' states');
select is(pg_temp.call('u-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000"}') $$) -> 'items' -> 0 ->> 'sourceLocale', 'en', 'the source locale is the first reviewed language');
select is(pg_temp.call('u-s12', $$ public.list_translation_tasks('{"search":"TR LIVE POST"}') $$) -> 'items' -> 0 ->> 'entityId', pg_temp.u(1), 'search is case-insensitive over the English title');
select is(pg_temp.ids(pg_temp.call('u-s12', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)), array['02', '21', '11', '01', '05'], 'u-s12 sees the ch-1 queue');
select is(pg_temp.ids(pg_temp.call('u-s03', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000"}') $$)), array['02', '21', '11', '01'], 'u-s03 (ch_jc) gets the ch-1 queue');
select is(pg_temp.ids(pg_temp.call('u-s01', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000"}') $$)), array['02', '21', '11', '01'], 'u-s01 gets the ch-1 queue');

-- ---- four-eyes on the last editor ------------------------------------------------------------------------------------------------------
select pg_temp.mark();
select is(pg_temp.err('u-s12', pg_temp.mk('event', 11, 'bg')), 'PT403|integration.errors.selfReview|self_action', 'u-s12 cannot review the text u-s12 edited last');
select is(pg_temp.new_rows(), 0, 'a refused review writes no audit row');
select is((select events.translation_status_bg from public.events where id = pg_temp.u(11)::uuid), 'needs_review', 'a refused review changes nothing');
select is(pg_temp.call('u-admin', pg_temp.mk('event', 11, 'bg')) -> 'locales' ->> 'bg', 'reviewed', 'u-admin is exempt from four-eyes and reviews it');
select is(pg_temp.new_rows('translation.reviewed'), 1, 'the review writes one translation.reviewed row');
select is((select entity_type || '/' || entity_id || '/' || chapter_id from public.audit_log where seq > (select s from mk) limit 1), 'event/' || pg_temp.u(11) || '/c0a00000-0000-4000-8000-000000000001', 'the audit row carries the source entity type, id and chapter');
select is((select reviewed_by from public.translation_reviews where entity_type = 'event' and entity_id = pg_temp.u(11)::uuid and locale = 'bg'), tests.uid('u-admin'), 'the ledger records the reviewer');
update public.events set translation_status_bg = 'needs_review' where id = pg_temp.u(11)::uuid;
select is(pg_temp.call('x-nat-officer', pg_temp.mk('event', 11, 'bg')) -> 'locales' ->> 'bg', 'reviewed', 'a national reviewer reviews a chapter event');
update public.events set translation_status_bg = 'needs_review' where id = pg_temp.u(11)::uuid;

-- ---- chapter junior councillor: create only -------------------------------------------------------------------------------------------
select pg_temp.mark();
select is(pg_temp.err('u-s03', pg_temp.upd('event', 11, 'bg', pg_temp.fe('jc'), 'reviewed')), 'PT403|integration.errors.forbidden|translation.review|permission_denied', 'u-s03: saving as reviewed needs translation.review');
select is(pg_temp.err('u-s03', pg_temp.mk('event', 11, 'bg')), 'PT403|integration.errors.forbidden|permission_denied', 'u-s03: marking reviewed needs translation.review');
select is(pg_temp.new_rows(), 0, 'the denials write nothing');
select is(pg_temp.call('u-s03', pg_temp.upd('event', 11, 'bg', pg_temp.fe('jc'))) -> 'locales' ->> 'bg', 'needs_review', 'u-s03 saves a version of the event');
select is((select last_editor from public.translation_reviews where entity_type = 'event' and entity_id = pg_temp.u(11)::uuid and locale = 'bg'), tests.uid('u-s03'), 'the ledger records the editor');
select is((select title_bg || '/' || summary_bg || '/' || description_bg from public.events where id = pg_temp.u(11)::uuid), 'Title jc/Summary jc/Description jc', 'the owner''s columns hold the text');
select is(pg_temp.new_rows('translation.updated'), 1, 'one translation.updated row');

-- ---- chapter secretary: create, not review ----------------------------------------------------------------------------------------------
select pg_temp.mark();
select is(pg_temp.call('u-officer', pg_temp.upd('event', 11, 'bg', pg_temp.fe('sec'))) ->> 'updatedAt', '2026-06-01T00:00:00.000Z', 'u-officer: the event updated_at moves to the business time');
select is((select last_editor from public.translation_reviews where entity_type = 'event' and entity_id = pg_temp.u(11)::uuid and locale = 'bg'), tests.uid('u-officer'), 'the last editor is now u-officer');
select is((select count(*)::int from public.audit_log where seq > (select s from mk) and action = 'translation.updated' and entity_type = 'event' and entity_id = pg_temp.u(11)
            and metadata = '{"entityType":"event","locale":"bg","state":"needs_review"}'::jsonb), 1, 'one translation.updated row with the documented metadata');
select is((select summary -> 'params' -> 'title' from public.audit_log where seq > (select s from mk) limit 1), '{"en":"TR chapter meeting","bg":"Title sec"}'::jsonb, 'the summary params carry the title with fallback');
select is(pg_temp.err('u-officer', pg_temp.upd('event', 11, 'bg', pg_temp.fe('sec'), 'reviewed')), 'PT403|integration.errors.forbidden|translation.review|permission_denied', 'u-officer: reviewed needs translation.review');
select is(pg_temp.err('u-officer', pg_temp.mk('event', 11, 'bg')), 'PT403|integration.errors.forbidden|permission_denied', 'u-officer: mark needs translation.review');
select is(pg_temp.err('u-officer', pg_temp.upd('event', 12, 'bg', pg_temp.fe('x'))), 'PT404|integration.errors.notFound', 'u-officer: a national draft event is hidden (PT404)');
select is(pg_temp.err('u-officer', pg_temp.upd('resource', 22, 'bg', pg_temp.fr('x'))), 'PT404|integration.errors.notFound', 'u-officer: a chapter 2 resource is hidden (PT404)');
select is(pg_temp.err('u-officer', pg_temp.upd('announcement', 4, 'bg', pg_temp.fa('x'))), 'PT403|integration.errors.forbidden|permission_denied', 'u-officer: a visible multi-chapter post needs both chapters (PT403)');
select is(pg_temp.err('u-officer', pg_temp.upd('announcement', 3, 'bg', pg_temp.fa('x'))), 'PT403|integration.errors.forbidden|permission_denied', 'u-officer: a visible national post gives PT403');
select is(pg_temp.new_rows(), 1, 'the denials wrote nothing');

-- u-s01: create only
select is(pg_temp.call('u-s01', pg_temp.upd('resource', 21, 'bg', pg_temp.fr('mc'))) -> 'locales' ->> 'bg', 'needs_review', 'u-s01 saves a version of the resource');
select is(pg_temp.err('u-s01', pg_temp.mk('resource', 21, 'bg')), 'PT403|integration.errors.forbidden|permission_denied', 'u-s01: mark is denied');
select is(pg_temp.err('u-s01', pg_temp.upd('resource', 21, 'bg', pg_temp.fr('mc'), 'reviewed')), 'PT403|integration.errors.forbidden|translation.review|permission_denied', 'u-s01: reviewed is denied');

-- ---- chapter chairman: create and review ------------------------------------------------------------------------------------------------
select pg_temp.mark();
select is(pg_temp.call('u-s12', pg_temp.mk('announcement', 1, 'bg')) -> 'locales' ->> 'bg', 'reviewed', 'u-s12 marks the bg post version reviewed');
select is(pg_temp.new_rows('translation.reviewed'), 1, 'one translation.reviewed row');
select is((select entity_type || '/' || entity_id from public.audit_log where seq > (select s from mk) limit 1), 'announcement/' || pg_temp.u(1), 'the post row uses the announcement entity type');
select is((select reviewed_by from public.translation_reviews where entity_type = 'announcement' and entity_id = pg_temp.u(1)::uuid and locale = 'bg'), tests.uid('u-s12'), 'the ledger reviewed_by is u-s12');
select is((select updated_at from public.posts where id = pg_temp.u(1)::uuid), '2026-05-20T10:00:00Z'::timestamptz, 'marking reviewed does not touch the post');
select is(pg_temp.call('u-s12', pg_temp.mk('announcement', 1, 'bg')) ->> 'id', 'announcement:' || pg_temp.u(1), 'marking again is idempotent');
select is(pg_temp.new_rows(), 1, 'the repeat wrote no audit row');
select is(pg_temp.err('u-s12', pg_temp.mk('event', 12, 'bg')), 'PT404|integration.errors.notFound', 'u-s12: a national draft event is hidden');
select is(pg_temp.err('x-nat-officer', pg_temp.mk('event', 12, 'bg')), 'PT409|messages.errors.translationIncomplete', 'a national reviewer: an incomplete version cannot be reviewed');
select is(pg_temp.err('u-s12', pg_temp.mk('event', 13, 'bg')), 'PT409|messages.errors.notEditable', 'a cancelled event is frozen (mark)');
select is(pg_temp.err('u-s12', pg_temp.mk('announcement', 6, 'bg')), 'PT409|messages.errors.notEditable', 'an archived post is frozen (mark)');
select is(pg_temp.err('u-s12', pg_temp.mk('resource', 23, 'bg')), 'PT409|messages.errors.notEditable', 'an archived resource is frozen (mark)');
select is(pg_temp.err('u-s12', pg_temp.upd('event', 13, 'bg', pg_temp.fe('x'))), 'PT409|messages.errors.notEditable', 'a cancelled event is frozen (update)');
select is(pg_temp.err('u-s12', pg_temp.upd('announcement', 6, 'bg', pg_temp.fa('x'))), 'PT409|messages.errors.notEditable', 'an archived post is frozen (update)');
select is(pg_temp.err('u-s12', pg_temp.upd('resource', 23, 'bg', pg_temp.fr('x'))), 'PT409|messages.errors.notEditable', 'an archived resource is frozen (update)');
select is(pg_temp.err('u-s12', pg_temp.mk('announcement', 3, 'bg')), 'PT403|integration.errors.forbidden|permission_denied', 'u-s12: a national post is out of reach (PT403)');
select is(pg_temp.err('u-s12', pg_temp.mk('announcement', 4, 'bg')), 'PT403|integration.errors.forbidden|permission_denied', 'u-s12: a multi-chapter post is out of reach (PT403)');

-- saving as reviewed with changed text: both rows, the request id on the first only
select pg_temp.mark();
select is(pg_temp.call('u-s12', pg_temp.upd('resource', 21, 'bg', pg_temp.fr('chair'), 'reviewed', '90000000-0000-4000-8000-0000000000a1')) -> 'locales' ->> 'bg', 'reviewed', 'u-s12 saves the resource version as reviewed');
select is(pg_temp.new_rows(), 2, 'two audit rows');
select is((select array_agg(action order by seq) from public.audit_log where seq > (select s from mk)), array['translation.updated', 'translation.reviewed'], 'updated first, then reviewed');
select is((select array_agg(request_id is not null order by seq) from public.audit_log where seq > (select s from mk)), array[true, false], 'the request id is on the first row only');
select is((select entity_type from public.audit_log where seq > (select s from mk) limit 1), 'resource', 'the resource rows use the resource entity type');
select is((select reviewed_by from public.translation_reviews where entity_type = 'resource' and entity_id = pg_temp.u(21)::uuid and locale = 'bg'), tests.uid('u-s12'), 'a self sign-off through the update RPC records u-s12 (open question Q-T2)');
-- replay
select pg_temp.mark();
select is(pg_temp.call('u-s12', pg_temp.upd('resource', 21, 'bg', pg_temp.fr('chair'), 'reviewed', '90000000-0000-4000-8000-0000000000a1')) ->> 'id', 'resource:' || pg_temp.u(21), 'the replay returns a fresh task');
select is(pg_temp.new_rows(), 0, 'the replay writes nothing');
select is(pg_temp.err('u-s12', pg_temp.upd('event', 11, 'bg', pg_temp.fe('other'), null, '90000000-0000-4000-8000-0000000000a1')), 'PT409|dbCore.errors.requestIdReused', 'the same id on another item raises requestIdReused');
select is(pg_temp.err('u-s12', pg_temp.mk('event', 11, 'bg', '90000000-0000-4000-8000-0000000000a1')), 'PT409|dbCore.errors.requestIdReused', 'the same id for the other RPC on another item raises requestIdReused');
select is(pg_temp.call('u-s01', pg_temp.upd('resource', 21, 'bg', pg_temp.fr('mc2'), null, '90000000-0000-4000-8000-0000000000a1')) ->> 'id', 'resource:' || pg_temp.u(21), 'another actor''s use of the id is an independent request');
select is(pg_temp.new_rows('translation.updated'), 1, 'the other actor''s request wrote its own row');

-- unchanged text
select pg_temp.mark();
select is(pg_temp.call('u-s12', pg_temp.upd('announcement', 5, 'en', '{"title":"TR public post","summary":"Summary of the public post","body":"Body of the public post"}')) ->> 'id', 'announcement:' || pg_temp.u(5), 'unchanged text and no state returns the task');
select is(pg_temp.new_rows(), 0, 'unchanged text writes no audit row');
select is((select updated_at from public.posts where id = pg_temp.u(5)::uuid), '2026-05-12T10:00:00Z'::timestamptz, 'unchanged text leaves the post alone');
select is(pg_temp.call('u-s12', pg_temp.upd('announcement', 5, 'en', '{"title":"TR public post","summary":"Summary of the public post","body":"Body of the public post"}', 'needs_review')) -> 'locales' ->> 'en', 'needs_review', 'unchanged text with needs_review moves the state');
select is(pg_temp.new_rows('translation.updated'), 1, 'and writes one translation.updated row');
select is((select public_approved_by from public.posts where id = pg_temp.u(5)::uuid), tests.uid('u-s12'), 'a state change alone keeps the public sign-off');
-- text of a published, signed-off post
select pg_temp.mark();
select is(pg_temp.call('u-s12', pg_temp.upd('announcement', 5, 'en', pg_temp.fa('pub'))) -> 'locales' ->> 'en', 'needs_review', 'a text edit of a published post is allowed');
select is((select status || '/' || (public_approved_by is null) || '/' || (public_approved_at is null) from public.posts where id = pg_temp.u(5)::uuid), 'published/true/true', 'the public sign-off is cleared and the post stays published (D-published-edit)');
select is((select updated_at from public.posts where id = pg_temp.u(5)::uuid), '2026-06-01T00:00:00Z'::timestamptz, 'a text edit touches the post for the stale-edit check');
-- a draft post with a missing language
select is(pg_temp.call('u-s12', pg_temp.upd('announcement', 2, 'bg', pg_temp.fa('draft'))) -> 'locales' ->> 'bg', 'needs_review', 'the missing language of a draft becomes needs_review');
select is((select state || '/' || last_editor::text from public.translation_reviews where entity_type = 'announcement' and entity_id = pg_temp.u(2)::uuid and locale = 'bg'), 'needs_review/' || tests.uid('u-s12'), 'the ledger row exists');
select is((select count(*)::int from public.post_translations where post_id = pg_temp.u(2)::uuid), 2, 'and the post_translations row exists');

-- ---- field validation (nothing is written) ----------------------------------------------------------------------------------------------
select pg_temp.mark();
select is(pg_temp.err('u-s12', pg_temp.upd('announcement', 1, 'bg', '{"title":"x","body":"y"}')), 'PT422|integration.errors.invalidFields|{"fields.summary": "validation.required"}', 'a missing field is required');
select is(pg_temp.err('u-s12', pg_temp.upd('announcement', 1, 'bg', '{"title":"x","summary":"   ","body":"y"}')), 'PT422|integration.errors.invalidFields|{"fields.summary": "validation.required"}', 'a whitespace field is required');
select is(pg_temp.err('u-s12', pg_temp.upd('announcement', 1, 'bg', '{"title":"x","summary":"s","body":"y","extra":"z"}')), 'PT422|integration.errors.unknownField|{"fields.extra": "integration.errors.unknownField"}', 'an extra key is an unknown field');
select is(pg_temp.err('u-s12', pg_temp.upd('resource', 21, 'bg', '{"title":"x","description":"y","summary":"z"}')), 'PT422|integration.errors.unknownField|{"fields.summary": "integration.errors.unknownField"}', 'a resource has no summary field');
select is(pg_temp.err('u-s12', pg_temp.upd('announcement', 1, 'bg', format('{"title":%s,"summary":"s","body":"y"}', to_json(repeat('t', 161))))), 'PT422|integration.errors.invalidFields|{"fields.title": "validation.tooLong|{\"count\": 160}"}', 'an over-long title');
select is(pg_temp.err('u-s12', pg_temp.upd('announcement', 1, 'bg', format('{"title":"t","summary":%s,"body":"y"}', to_json(repeat('s', 301))))), 'PT422|integration.errors.invalidFields|{"fields.summary": "validation.tooLong|{\"count\": 300}"}', 'an over-long summary');
select is(pg_temp.err('u-s12', pg_temp.upd('announcement', 1, 'bg', format('{"title":"t","summary":"s","body":%s}', to_json(repeat('b', 20001))))), 'PT422|integration.errors.invalidFields|{"fields.body": "validation.tooLong|{\"count\": 20000}"}', 'an over-long body');
select is(pg_temp.err('u-s12', pg_temp.upd('resource', 21, 'bg', format('{"title":"t","description":%s}', to_json(repeat('d', 5001))))), 'PT422|integration.errors.invalidFields|{"fields.description": "validation.tooLong|{\"count\": 5000}"}', 'a 5001-character resource description');
select is(pg_temp.err('u-s12', pg_temp.upd('event', 11, 'bg', format('{"title":"t","summary":"s","description":%s}', to_json(repeat('d', 20001))))), 'PT422|integration.errors.invalidFields|{"fields.description": "validation.tooLong|{\"count\": 20000}"}', 'a 20001-character event description');
select is(pg_temp.err('u-s12', pg_temp.upd('resource', 21, 'bg', 'null')), 'PT422|integration.errors.invalidFields|{"fields": "validation.required"}', 'fields must be an object');
select is(pg_temp.err('u-s12', pg_temp.upd('video', 21, 'bg', pg_temp.fr('x'))), 'PT422|validation.selectOption|{"entityType": "validation.selectOption"}', 'an unknown entity type');
select is(pg_temp.err('u-s12', pg_temp.upd('resource', 21, 'fr', pg_temp.fr('x'))), 'PT422|validation.selectOption|{"locale": "validation.selectOption"}', 'an unknown locale');
select is(pg_temp.err('u-s12', pg_temp.upd('resource', 21, 'bg', pg_temp.fr('x'), 'missing')), 'PT422|validation.selectOption|{"state": "validation.selectOption"}', 'a state outside needs_review and reviewed');
select is(pg_temp.err('u-s12', pg_temp.mk('video', 21, 'bg')), 'PT422|validation.selectOption|{"entityType": "validation.selectOption"}', 'mark: an unknown entity type');
select is(pg_temp.err('u-s12', pg_temp.mk('resource', 21, 'fr')), 'PT422|validation.selectOption|{"locale": "validation.selectOption"}', 'mark: an unknown locale');
select is(pg_temp.new_rows(), 0, 'no validation failure wrote an audit row');

-- ---- a chapter 2 chairman ---------------------------------------------------------------------------------------------------------------
select is(pg_temp.err('x-ch2-chairman', pg_temp.upd('announcement', 1, 'bg', pg_temp.fa('x'))), 'PT404|integration.errors.notFound', 'x-ch2-chairman: a ch-1 post is hidden');
select is(pg_temp.err('x-ch2-chairman', pg_temp.upd('event', 11, 'bg', pg_temp.fe('x'))), 'PT404|integration.errors.notFound', 'x-ch2-chairman: a ch-1 event is hidden');
select is(pg_temp.err('x-ch2-chairman', pg_temp.upd('resource', 21, 'bg', pg_temp.fr('x'))), 'PT404|integration.errors.notFound', 'x-ch2-chairman: a ch-1 resource is hidden');
select is(pg_temp.err('x-ch2-chairman', pg_temp.mk('resource', 21, 'bg')), 'PT404|integration.errors.notFound', 'x-ch2-chairman: marking a ch-1 resource is hidden');
select is(pg_temp.call('x-ch2-chairman', pg_temp.upd('resource', 22, 'bg', pg_temp.fr('ch2'))) -> 'locales' ->> 'bg', 'needs_review', 'x-ch2-chairman edits the ch-2 resource');

select is(pg_temp.sids(pg_temp.call('x-ch2-chairman', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)), array['22'], 'x-ch2-chairman: the queue holds the ch-2 resource only');
select is(pg_temp.err('x-ch2-chairman', pg_temp.mk('resource', 22, 'bg')), 'PT403|integration.errors.selfReview|self_action', 'x-ch2-chairman cannot review the text they edited last');

-- ---- multi-chapter holder ---------------------------------------------------------------------------------------------------------------

select is(pg_temp.sids(pg_temp.call('x-multi', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)), array['01', '02', '05', '11', '21'], 'x-multi: ch-1 items only, not tr-res-ch2 and not the multi-chapter post');
select is(pg_temp.err('x-multi', pg_temp.upd('announcement', 4, 'bg', pg_temp.fa('x'))), 'PT403|integration.errors.forbidden|permission_denied', 'x-multi: the multi-chapter post needs both chapters (PT403)');
select is(pg_temp.err('x-multi', pg_temp.upd('resource', 22, 'bg', pg_temp.fr('x'))), 'PT404|integration.errors.notFound', 'x-multi: the ch-2 resource is hidden or out of reach');

-- ---- national roles and filters ---------------------------------------------------------------------------------------------------------
select is(pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)), array['01', '02', '03', '04', '05', '11', '12', '21', '22'], 'x-nat-officer: every editable item of every chapter');
select is(pg_temp.sids(pg_temp.call('u-national-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)), pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)), 'u-national-officer sees the same queue');
select is(pg_temp.sids(pg_temp.call('u-admin', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)), pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$)), 'u-admin sees the same queue');
select is(pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"missing"}') $$)), array['12'], 'filter state: missing');
select is(pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all","entityType":"event"}') $$)), array['11', '12'], 'filter entityType: event');
select is(pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"needs_review","locale":"en"}') $$)), array['04', '05'], 'filter locale en with needs_review considers one language');
select is(pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"reviewed","locale":"bg"}') $$)), array['01', '03', '05'], 'filter locale bg with reviewed');
select is(pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"tr chapter 2 HANDBOOK"}') $$)), array['22'], 'search matches the English title, case-insensitively');
select is(pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"НАЦИОНАЛЕН пост","state":"all"}') $$)), array['03'], 'search matches the Bulgarian title, case-insensitively');
select is(pg_temp.sids(pg_temp.call('x-nat-officer', format($f$ public.list_translation_tasks('{"search":"%s"}') $f$, pg_temp.u(22)))), array['22'], 'search matches the entity id');
select is(pg_temp.sids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000%"}') $$)), '{}', 'the search is not a LIKE pattern');
select is((pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all","limit":3,"offset":3}') $$) ->> 'total')::int, 9, 'the total is counted before limit and offset');
select is(pg_temp.ids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all","limit":3,"offset":3}') $$)),
  (select array_agg(i) from (select i from unnest(pg_temp.ids(pg_temp.call('x-nat-officer', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000","state":"all"}') $$))) with ordinality t(i, o) where o between 4 and 6) s), 'limit and offset page the same order');
select is(pg_temp.err('x-nat-officer', $$ select public.list_translation_tasks('{"bogus":1}') $$), 'PT422|integration.errors.invalidQuery|{"bogus": "integration.errors.invalidQuery"}', 'an unknown query key');
select is(pg_temp.err('x-nat-officer', $$ select public.list_translation_tasks('{"limit":0}') $$), 'PT422|integration.errors.invalidQuery|{"limit": "integration.errors.invalidQuery"}', 'limit 0');
select is(pg_temp.err('x-nat-officer', $$ select public.list_translation_tasks('{"limit":101}') $$), 'PT422|integration.errors.invalidQuery|{"limit": "integration.errors.invalidQuery"}', 'limit 101');
select is(pg_temp.err('x-nat-officer', $$ select public.list_translation_tasks('{"offset":-1}') $$), 'PT422|integration.errors.invalidQuery|{"offset": "integration.errors.invalidQuery"}', 'a negative offset');
select is(pg_temp.err('x-nat-officer', $$ select public.list_translation_tasks('{"state":"done"}') $$), 'PT422|integration.errors.invalidQuery|{"state": "integration.errors.invalidQuery"}', 'an unknown state');
select is(pg_temp.err('x-nat-officer', $$ select public.list_translation_tasks('{"locale":"fr"}') $$), 'PT422|integration.errors.invalidQuery|{"locale": "integration.errors.invalidQuery"}', 'an unknown locale');
select is(pg_temp.err('x-nat-officer', format($f$ select public.list_translation_tasks('{"search":"%s"}') $f$, repeat('a', 161))), 'PT422|integration.errors.invalidQuery|{"search": "integration.errors.invalidQuery"}', 'a search over 160 characters');
select is(pg_temp.err('x-nat-officer', $$ select public.list_translation_tasks('[]') $$), 'PT422|integration.errors.invalidQuery|{"query": "integration.errors.invalidQuery"}', 'a query that is not an object');

-- ---- the view ------------------------------------------------------------------------------------------------------------------------------
select ok(jsonb_array_length(tests.rows_as('u-s12', $$ select * from public.translation_reviews_v where entity_id = '90000000-0000-4000-8000-000000000001' $$)) = 2, 'u-s12 reads both ledger rows of a ch-1 item');
select is(jsonb_array_length(tests.rows_as('u-s12', $$ select * from public.translation_reviews_v where entity_id = '90000000-0000-4000-8000-000000000022' $$)), 0, 'u-s12 reads no ledger row of a ch-2 item');
select is(jsonb_array_length(tests.rows_as('u-s12', $$ select * from public.translation_reviews_v where entity_id = '90000000-0000-4000-8000-000000000004' $$)), 0, 'u-s12 reads no ledger row of a multi-chapter item');
select is(jsonb_array_length(tests.rows_as('x-nat-officer', $$ select * from public.translation_reviews_v where entity_id::text like '90000000-0000-4000-8000%' $$)), 24, 'a national holder reads every ledger row');
select is(jsonb_array_length(tests.rows_as('x-ch2-chairman', $$ select * from public.translation_reviews_v where entity_id = '90000000-0000-4000-8000-000000000021' $$)), 0, 'the ch-2 chairman reads no ch-1 ledger row');

-- ---- no notification ------------------------------------------------------------------------------------------------------------------------
select is((select count(*) from public.notifications), (select n from notif0), 'no RPC of this item sent a notification');

select * from finish();
rollback;
