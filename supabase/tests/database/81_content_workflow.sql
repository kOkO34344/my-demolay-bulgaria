-- Content workflow: a persona x status matrix over every RPC (each call is rolled back inside its own
-- subtransaction), then real sequences: no double publish, idempotent replays, request id reuse,
-- stale updates, denied actions that leave state, audit and notifications unchanged, and audit
-- rows carrying the owning chapter and this transaction's txid. Clock fixed at 2026-06-01.
begin;
select plan(138);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;

-- Runs a statement as the persona inside a subtransaction that is always rolled back; returns 'ok' or the SQLSTATE.
create function pg_temp.try(p text, q text) returns text language plpgsql as $$
declare
  v_state text;
begin
  begin
    perform tests.as_persona(p);
    execute q;
    raise exception 'rolled back' using errcode = 'XXOK0';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
  end;
  perform tests.reset();
  return case v_state when 'XXOK0' then 'ok' else v_state end;
end $$;

create function pg_temp.call(fn text, n int, extra text default '') returns text language sql as $$
  select format('select public.%s(%L%s)', fn, pg_temp.pid(n), extra) $$;

create temp table cases (persona text, label text, q text, expect text);
insert into cases values
  -- submit_post
  ('u-s03', 'submit: the author (a minor Junior Councilor) submits a complete draft', pg_temp.call('submit_post', 19), 'ok'),
  ('u-officer', 'submit: a secretary submits a ch-1 draft', pg_temp.call('submit_post', 19), 'ok'),
  ('u-s12', 'submit: a chairman submits a ch-1 draft', pg_temp.call('submit_post', 19), 'ok'),
  ('u-treasurer', 'submit: a treasurer cannot see the draft (PT404)', pg_temp.call('submit_post', 19), 'PT404'),
  ('u-member', 'submit: an ordinary member cannot see the draft (PT404)', pg_temp.call('submit_post', 19), 'PT404'),
  ('x-ch2-chairman', 'submit: the ch-2 chairman cannot see a ch-1 draft (PT404)', pg_temp.call('submit_post', 19), 'PT404'),
  ('u-s03', 'submit: a submitted post cannot be submitted again (PT403)', pg_temp.call('submit_post', 14), 'PT403'),
  ('u-s03', 'submit: an archived post cannot be submitted (PT403)', pg_temp.call('submit_post', 17), 'PT403'),
  ('u-s03', 'submit: a draft without a Bulgarian version fails the ready rules (PT422)', pg_temp.call('submit_post', 12), 'PT422'),
  -- withdraw_post
  ('u-officer', 'withdraw: the author withdraws their submission', pg_temp.call('withdraw_post', 15), 'ok'),
  ('u-s03', 'withdraw: a minor author withdraws their submission', pg_temp.call('withdraw_post', 14), 'ok'),
  ('u-s12', 'withdraw: a chairman who is not the author cannot (PT403)', pg_temp.call('withdraw_post', 15), 'PT403'),
  ('u-s01', 'withdraw: the Master Councilor who is not the author cannot (PT403)', pg_temp.call('withdraw_post', 15), 'PT403'),
  ('u-s03', 'withdraw: a draft cannot be withdrawn (PT403)', pg_temp.call('withdraw_post', 19), 'PT403'),
  -- publish_post
  ('u-s12', 'publish: a chairman publishes a draft', pg_temp.call('publish_post', 19), 'ok'),
  ('u-s01', 'publish: the Master Councilor publishes a draft', pg_temp.call('publish_post', 19), 'ok'),
  ('u-officer', 'publish: a secretary cannot publish (PT403)', pg_temp.call('publish_post', 19), 'PT403'),
  ('u-s03', 'publish: a Junior Councilor cannot publish (PT403)', pg_temp.call('publish_post', 19), 'PT403'),
  ('u-s12', 'publish: a chairman publishes a submission (publish and approve)', pg_temp.call('publish_post', 15), 'ok'),
  ('u-national-officer', 'publish: a national coordinator publishes a ch-1 submission', pg_temp.call('publish_post', 15), 'ok'),
  ('u-s01', 'publish: the Master Councilor holds publish but not approve, so a submission needs more (PT403)', pg_temp.call('publish_post', 15), 'PT403'),
  ('x-ch2-chairman', 'publish: the ch-2 chairman cannot see a ch-1 submission (PT404)', pg_temp.call('publish_post', 15), 'PT404'),
  ('u-s12', 'publish: a published post cannot be published again (PT403)', pg_temp.call('publish_post', 5), 'PT403'),
  ('u-s12', 'publish: a draft without a Bulgarian version fails the ready rules (PT422)', pg_temp.call('publish_post', 12), 'PT422'),
  ('u-national-officer', 'publish: a national coordinator publishes a national submission', pg_temp.call('publish_post', 16), 'ok'),
  ('u-s12', 'publish: a chapter chairman cannot see a national submission (PT404)', pg_temp.call('publish_post', 16), 'PT404'),
  -- return_post
  ('u-s12', 'return: a chairman returns a submission with a note', pg_temp.call('return_post', 14, ', ''Please add the date.'''), 'ok'),
  ('u-s12', 'return: a blank note fails (PT422)', pg_temp.call('return_post', 14, ', ''   '''), 'PT422'),
  ('u-s12', 'return: a missing note fails (PT422)', pg_temp.call('return_post', 14, ', null'), 'PT422'),
  ('u-s12', 'return: a note over 1000 characters fails (PT422)', pg_temp.call('return_post', 14, format(', %L', repeat('x', 1001))), 'PT422'),
  ('u-s01', 'return: the Master Councilor holds no post.approve (PT403)', pg_temp.call('return_post', 14, ', ''note'''), 'PT403'),
  ('u-officer', 'return: a secretary cannot return (PT403)', pg_temp.call('return_post', 15, ', ''note'''), 'PT403'),
  ('u-s12', 'return: a draft cannot be returned (PT403)', pg_temp.call('return_post', 19, ', ''note'''), 'PT403'),
  -- archive_post
  ('u-s12', 'archive: a chairman archives a published post', pg_temp.call('archive_post', 5), 'ok'),
  ('u-s01', 'archive: the Master Councilor archives a published post', pg_temp.call('archive_post', 5), 'ok'),
  ('u-officer', 'archive: a secretary cannot archive (PT403)', pg_temp.call('archive_post', 5), 'PT403'),
  ('u-treasurer', 'archive: a treasurer cannot archive (PT403)', pg_temp.call('archive_post', 5), 'PT403'),
  ('u-s12', 'archive: a draft cannot be archived (PT403)', pg_temp.call('archive_post', 19), 'PT403'),
  ('u-p01', 'archive: a ch-2 Master Councilor cannot see a ch-1 post (PT404)', pg_temp.call('archive_post', 6), 'PT404'),
  ('x-ch2-chairman', 'archive: the ch-2 chairman cannot see a ch-1 post either (PT404)', pg_temp.call('archive_post', 5), 'PT404'),
  -- restore_post
  ('u-s12', 'restore: a chairman restores an archived post', pg_temp.call('restore_post', 17), 'ok'),
  ('u-officer', 'restore: a secretary cannot restore (PT403)', pg_temp.call('restore_post', 17), 'PT403'),
  ('u-s12', 'restore: a published post cannot be restored (PT403)', pg_temp.call('restore_post', 5), 'PT403'),
  -- approve_post_public
  ('u-s12', 'approve public: an adult chairman signs the minor''s hike off', pg_temp.call('approve_post_public', 7), 'ok'),
  ('u-national-officer', 'approve public: a national coordinator signs the hike off', pg_temp.call('approve_post_public', 7), 'ok'),
  ('u-officer', 'approve public: a secretary holds no post.approve (PT403)', pg_temp.call('approve_post_public', 7), 'PT403'),
  ('u-s01', 'approve public: the Master Councilor holds no post.approve (PT403)', pg_temp.call('approve_post_public', 7), 'PT403'),
  ('u-s12', 'approve public: an already signed-off post cannot be approved again (PT403)', pg_temp.call('approve_post_public', 6), 'PT403'),
  ('u-s12', 'approve public: a post that did not ask for the public site (PT403)', pg_temp.call('approve_post_public', 5), 'PT403'),
  -- translations
  ('u-officer', 'translation: a secretary writes the Bulgarian version of a draft', pg_temp.call('set_post_translation', 12, ', ''bg'', ''Заглавие'', ''Резюме'', ''Текст'''), 'ok'),
  ('u-treasurer', 'translation: a treasurer cannot see the draft (PT404)', pg_temp.call('set_post_translation', 12, ', ''bg'', ''Заглавие'', ''Резюме'', ''Текст'''), 'PT404'),
  ('u-s12', 'translation: an archived post cannot be translated (PT403)', pg_temp.call('set_post_translation', 17, ', ''bg'', ''Заглавие'', ''Резюме'', ''Текст'''), 'PT403'),
  ('u-officer', 'translation: blanking the title of a submitted post fails (PT422)', pg_temp.call('set_post_translation', 15, ', ''en'', '''', ''Summary'', ''Body'''), 'PT422'),
  ('u-officer', 'translation: an unknown locale fails (PT422)', pg_temp.call('set_post_translation', 12, ', ''fr'', ''A'', ''B'', ''C'''), 'PT422'),
  ('u-s12', 'translation review: a chairman reviews a version', pg_temp.call('review_post_translation', 6, ', ''en'''), 'ok'),
  ('u-officer', 'translation review: a secretary holds no translation.review (PT403)', pg_temp.call('review_post_translation', 6, ', ''en'''), 'PT403'),
  ('u-s12', 'translation review: a missing version fails (PT422)', pg_temp.call('review_post_translation', 12, ', ''bg'''), 'PT422'),
  -- locked accounts holding roles
  ('x-locked-suspended', 'locked: a suspended secretary cannot submit (PT403)', pg_temp.call('submit_post', 19), 'PT403'),
  ('x-locked-pending', 'locked: a pending secretary cannot publish (PT403)', pg_temp.call('publish_post', 19), 'PT403'),
  ('x-locked-expelled', 'locked: an expelled secretary cannot archive (PT403)', pg_temp.call('archive_post', 5), 'PT403'),
  ('u-s11', 'locked: a pending member cannot read (PT403)', pg_temp.call('get_post', 5), 'PT403'),
  ('u-s10', 'locked: a suspended member cannot list (PT403)', 'select public.list_posts()', 'PT403');

select ok(pg_temp.try(c.persona, c.q) = c.expect, c.label) from cases c order by c.ctid;

-- create_post and update_post inputs ------------------------------------------------------------------------
create function pg_temp.input(p_scope text, p_ids text, p_pinned boolean default false) returns text language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', 'Spring camp', 'summary', 'Short', 'body', 'Long text'),
      'bg', jsonb_build_object('title', 'Пролетен лагер', 'summary', 'Кратко', 'body', 'Дълъг текст')),
    'audience', jsonb_build_object('scope', p_scope, 'chapterIds', p_ids::jsonb, 'visibility', 'all_members'),
    'pinned', p_pinned, 'attachments', '[]'::jsonb, 'relatedIds', '[]'::jsonb, 'photos', '[]'::jsonb, 'publicMirror', false)::text $$;
create temp table creates (persona text, label text, q text, expect text);
insert into creates values
  ('u-officer', 'create: a secretary creates a ch-1 post', format('select public.create_post(%L::jsonb)', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'ok'),
  ('u-s03', 'create: a minor Junior Councilor creates a ch-1 post', format('select public.create_post(%L::jsonb)', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'ok'),
  ('u-officer', 'create: a secretary cannot create for ch-2 (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000002"]')), 'PT403'),
  ('u-officer', 'create: a secretary cannot create a national post (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('national', '[]')), 'PT403'),
  ('u-officer', 'create: a secretary cannot create a Europe post (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('europe', '[]')), 'PT403'),
  ('u-officer', 'create: pinning needs post.publish (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]', true)), 'PT403'),
  ('u-s12', 'create: a chairman may pin a ch-1 post', format('select public.create_post(%L::jsonb)', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]', true)), 'ok'),
  ('u-s12', 'create: a chapter chairman cannot create a national post (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('national', '[]')), 'PT403'),
  ('x-nat-officer', 'create: a national secretary creates a national post', format('select public.create_post(%L::jsonb)', pg_temp.input('national', '[]')), 'ok'),
  ('x-nat-officer', 'create: a national secretary creates a Europe post', format('select public.create_post(%L::jsonb)', pg_temp.input('europe', '[]')), 'ok'),
  ('x-nat-officer', 'create: a national secretary creates a multi-chapter post', format('select public.create_post(%L::jsonb)', pg_temp.input('multi_chapter', '["c0a00000-0000-4000-8000-000000000001","c0a00000-0000-4000-8000-000000000002"]')), 'ok'),
  ('u-s12', 'create: a ch-1 chairman cannot address ch-2 as well (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('multi_chapter', '["c0a00000-0000-4000-8000-000000000001","c0a00000-0000-4000-8000-000000000002"]')), 'PT403'),
  ('x-multi', 'create: a ch-1 secretary who is a ch-2 treasurer cannot address both (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('multi_chapter', '["c0a00000-0000-4000-8000-000000000001","c0a00000-0000-4000-8000-000000000002"]')), 'PT403'),
  ('u-member', 'create: an ordinary member cannot create (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'PT403'),
  ('u-par1', 'create: the linked parent cannot create (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'PT403'),
  ('x-locked-suspended', 'create: a suspended secretary cannot create (PT403)', format('select public.create_post(%L::jsonb)', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'PT403'),
  ('u-officer', 'update: a secretary edits their returned draft', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'ok'),
  ('u-s03', 'update: a Junior Councilor edits a ch-1 draft (post.update)', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'ok'),
  ('u-treasurer', 'update: a treasurer cannot see the draft (PT404)', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'PT404'),
  ('u-officer', 'update: a published post needs post.publish (PT403)', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(5), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'PT403'),
  ('u-s12', 'update: a chairman edits a published post', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(5), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]', true)), 'ok'),
  ('u-s12', 'update: an archived post cannot be edited (PT403)', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(17), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')), 'PT403'),
  ('u-officer', 'update: moving a draft to ch-2 needs post.create there (PT403)', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000002"]')), 'PT403'),
  ('u-officer', 'update: pinning a draft needs post.publish (PT403)', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]', true)), 'PT403');
select ok(pg_temp.try(c.persona, c.q) = c.expect, c.label) from creates c order by c.ctid;

-- real sequences ---------------------------------------------------------------------------------------------
create function pg_temp.audits(a text, n int) returns int language sql as $$
  select count(*)::int from public.audit_log where action = a and entity_id = pg_temp.pid(n)::text $$;
create function pg_temp.notes(u text, k text) returns int language sql as $$
  select count(*)::int from public.notifications where user_id = tests.uid(u) and title ->> 'key' = k || '.title' $$;

-- 1. no double publish, no double notification
select is(tests.rows_as('u-s12', format('select public.publish_post(%L) ->> ''status'' as s', pg_temp.pid(19))) -> 0 ->> 's', 'published', 'a chairman publishes the draft');
select is(pg_temp.audits('post.published', 19), 1, 'publishing writes one post.published audit row');
select is(pg_temp.notes('u-s03', 'messages.notifications.postPublishedAuthor'), 1, 'the author is told once');
select ok(tests.throws_code('u-s12', format('select public.publish_post(%L)', pg_temp.pid(19)), 'PT403'), 'a second publish_post raises PT403');
select ok(tests.throws_code('u-s12', format('select public.publish_post(%L)', pg_temp.pid(19)), 'PT403') and true, 'a second publish_post raises PT403 again');
select is(pg_temp.audits('post.published', 19), 1, 'the repeated publish added no audit row');
select is(pg_temp.notes('u-s03', 'messages.notifications.postPublishedAuthor'), 1, 'the repeated publish added no notification');
select is((select status from public.posts where id = pg_temp.pid(19)), 'published', 'the post stays published');
select is((select reviewer_id from public.posts where id = pg_temp.pid(19)), tests.uid('u-s12'), 'the publisher is the reviewer');
select cmp_ok((select published_at from public.posts where id = pg_temp.pid(19)), '=', '2026-06-01T00:00:00Z'::timestamptz, 'published_at follows the clock');

-- 2. denied actions change nothing
create temp table before_denied as select
  (select count(*) from public.audit_log) as audits, (select count(*) from public.notifications) as notes,
  (select status || updated_at::text from public.posts where id = pg_temp.pid(15)) as post_state;
select ok(tests.throws_code('u-s01', format('select public.publish_post(%L)', pg_temp.pid(15)), 'PT403'), 'the Master Councilor cannot publish a submission');
select ok(tests.throws_code('u-officer', format('select public.return_post(%L, ''note'')', pg_temp.pid(15)), 'PT403'), 'a secretary cannot return a submission');
select ok(tests.throws_code('u-s12', format('select public.restore_post(%L)', pg_temp.pid(15)), 'PT403'), 'a chairman cannot restore a submission');
select ok(tests.throws_code('x-ch2-chairman', format('select public.archive_post(%L)', pg_temp.pid(15)), 'PT404'), 'the ch-2 chairman cannot even see the submission');
select is((select count(*) from public.audit_log), (select audits from before_denied), 'denied actions wrote no audit row');
select is((select count(*) from public.notifications), (select notes from before_denied), 'denied actions wrote no notification');
select is((select status || updated_at::text from public.posts where id = pg_temp.pid(15)), (select post_state from before_denied), 'denied actions left the post unchanged');

-- 3. withdraw is author only; return needs a note; return and restore reset the fields
select is(tests.rows_as('u-officer', format('select public.withdraw_post(%L) ->> ''status'' as s', pg_temp.pid(15))) -> 0 ->> 's', 'draft', 'the author withdraws their submission');
select is((select submitted_at from public.posts where id = pg_temp.pid(15)), null, 'withdrawing clears submitted_at');
select is(tests.rows_as('u-s12', format('select public.return_post(%L, ''  Please add the date.  '') as r', pg_temp.pid(14))) -> 0 -> 'r' ->> 'reviewNote', 'Please add the date.', 'the note is trimmed');
select is((select status from public.posts where id = pg_temp.pid(14)), 'draft', 'returning moves the post back to draft');
select is((select reviewer_id from public.posts where id = pg_temp.pid(14)), tests.uid('u-s12'), 'returning records the reviewer');
select is(pg_temp.notes('u-s03', 'messages.notifications.postReturned'), 1, 'the minor author is told about the return');
select is(tests.rows_as('u-s12', format('select public.restore_post(%L) as r', pg_temp.pid(17))) -> 0 -> 'r' ->> 'status', 'draft', 'restoring an archived post gives a draft');
select is((select published_at is null and archived_at is null and submitted_at is null and review_note is null from public.posts where id = pg_temp.pid(17)), true, 'restore resets the dates and the note');
select is(tests.rows_as('u-s12', format('select public.archive_post(%L) as r', pg_temp.pid(5))) -> 0 -> 'r' ->> 'pinned', 'false', 'archiving unpins the post');

-- 4. idempotency: same request id, same action = replay; another action = PT409; another actor = independent
select is(tests.rows_as('u-s12', format('select public.publish_post(%L, %L) ->> ''status'' as s', pg_temp.pid(15), '00000000-0000-4000-8000-0000000000b1')) -> 0 ->> 's', 'published', 'publish with a request id');
select is((select count(*)::int from public.audit_log where request_id = '00000000-0000-4000-8000-0000000000b1'), 1, 'one audit row carries the request id');
create temp table before_replay as select (select count(*) from public.audit_log) as audits, (select count(*) from public.notifications) as notes;
select is(tests.rows_as('u-s12', format('select public.publish_post(%L, %L) ->> ''status'' as s', pg_temp.pid(15), '00000000-0000-4000-8000-0000000000b1')) -> 0 ->> 's', 'published', 'the replay returns a freshly built post');
select is((select count(*) from public.audit_log), (select audits from before_replay), 'the replay wrote no audit row');
select is((select count(*) from public.notifications), (select notes from before_replay), 'the replay sent no notification');
select ok(tests.throws_code('u-s12', format('select public.archive_post(%L, %L)', pg_temp.pid(15), '00000000-0000-4000-8000-0000000000b1'), 'PT409', 'dbCore.errors.requestIdReused'), 'the same request id for another action raises PT409');
select ok(tests.throws_code('u-s12', format('select public.publish_post(%L, %L)', pg_temp.pid(16), '00000000-0000-4000-8000-0000000000b1'), 'PT404'), 'a replay of a request id is authorized first: another post the actor cannot see is PT404');
select is(pg_temp.try('u-national-officer', format('select public.archive_post(%L, %L)', pg_temp.pid(15), '00000000-0000-4000-8000-0000000000b1')), 'ok', 'another actor''s use of the same request id is an independent request');

-- 5. stale updates (finding C3)
select ok(tests.throws_code('u-officer', format('select public.update_post(%L, %L::jsonb, %L)', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]'), '2000-01-01T00:00:00Z'), 'PT409', 'postsDb.errors.stale'), 'a stale p_expected_updated_at raises PT409');
select is(pg_temp.try('u-officer', format('select public.update_post(%L, %L::jsonb, %L)', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]'),
  to_char((select updated_at from public.posts where id = pg_temp.pid(13)) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))), 'ok', 'the current version (millisecond precision) is accepted');

-- 6. audit rows: owning chapter, entity type, this transaction, field names only
select tests.rows_as('u-officer', format('select public.create_post(%L::jsonb) as r', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]')));
select tests.rows_as('x-nat-officer', format('select public.create_post(%L::jsonb) as r', pg_temp.input('multi_chapter', '["c0a00000-0000-4000-8000-000000000001","c0a00000-0000-4000-8000-000000000002"]')));
select tests.rows_as('x-nat-officer', format('select public.create_post(%L::jsonb) as r', pg_temp.input('national', '[]')));
select is((select count(*)::int from public.audit_log where action = 'post.created' and txid = txid_current()), 3, 'each create_post wrote one audit row');
select is((select chapter_id from public.audit_log where action = 'post.created' and actor_id = tests.uid('u-officer') and txid = txid_current()), 'c0a00000-0000-4000-8000-000000000001'::uuid, 'a chapter post is audited under its chapter');
select is((select count(*)::int from public.audit_log where action = 'post.created' and actor_id = tests.uid('x-nat-officer') and chapter_id is null and txid = txid_current()), 2, 'national and multi-chapter posts are audited with a null chapter');
select is((select count(*)::int from public.audit_log where entity_type = 'announcement' and txid <> txid_current() and at >= transaction_timestamp()), 0, 'every announcement audit row of this test carries the transaction id');
select is((select count(*)::int from public.audit_log where entity_type = 'announcement' and summary ->> 'kind' <> 'key'), 0, 'audit summaries are i18n keys');
select is(tests.rows_as('u-officer', format('select public.update_post(%L, %L::jsonb) as r', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]'))) is not null, true, 'update_post runs');
select is((select metadata -> 'fields' from public.audit_log where action = 'post.updated' and entity_id = pg_temp.pid(13)::text order by seq desc limit 1), '["translations.en", "translations.bg"]'::jsonb, 'post.updated metadata lists field names only');
select is((select count(*)::int from public.audit_log a where a.entity_type = 'announcement' and (a.metadata::text ~ 'Spring camp' or a.metadata::text ~ '@')), 0, 'audit metadata holds no text of the post');

-- 7. the update keeps the translation state rules (computeTranslationStatus)
select is((select state from public.post_translations where post_id = pg_temp.pid(13) and locale = 'en'), 'needs_review', 'a secretary (no translation.review) leaves a changed version needing review');
select is(tests.rows_as('u-s12', format('select public.update_post(%L, %L::jsonb) as r', pg_temp.pid(13), pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]'))) is not null, true, 'a chairman saves the same text');
select is((select state from public.post_translations where post_id = pg_temp.pid(13) and locale = 'en'), 'needs_review', 'unchanged text keeps its state');
select is(tests.rows_as('u-s12', format('select public.set_post_translation(%L, ''en'', ''Spring camp 2'', ''Short'', ''Long text'') as r', pg_temp.pid(13))) is not null, true, 'a chairman changes the English version');
select is((select state from public.post_translations where post_id = pg_temp.pid(13) and locale = 'en'), 'reviewed', 'a reviewer''s change is reviewed at once');
select is((select count(*)::int from public.audit_log where action = 'translation.updated' and entity_id = pg_temp.pid(13)::text), 1, 'set_post_translation audits translation.updated');
select is(tests.rows_as('u-s12', format('select public.review_post_translation(%L, ''bg'') as r', pg_temp.pid(13))) is not null, true, 'a chairman reviews the Bulgarian version');
select is((select count(*)::int from public.audit_log where action = 'translation.reviewed' and entity_id = pg_temp.pid(13)::text), 1, 'review_post_translation audits translation.reviewed');

select * from finish();
rollback;
