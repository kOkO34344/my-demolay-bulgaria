-- Transaction-local gate: the deferred require_audit triggers run at COMMIT, so the gate must stay open
-- until then (a `reset dm.seeding` at the end of the file would close it too early).
set local dm.seeding = 'on';

-- Content fixtures (M3.1). Fictional announcements on the persona catalogue (no persona is defined
-- here). Fixed uuids: post n is a0NN0000-0000-4000-8000-0000000000NN, photo n is f0f00000-...-NN.
-- The fixed clock of the tests is 2026-06-01; every date below is earlier.
-- ch-1..ch-5 are c0a00000-0000-4000-8000-00000000000{1..5}.

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid
$$;
create function pg_temp.ch(n int) returns uuid language sql immutable as $$
  select ('c0a00000-0000-4000-8000-00000000000' || n::text)::uuid
$$;

-- n, status, scope, visibility, chapters, pinned, author, reviewer, note, requested, approved_by, slug, kind of dates
create temp table seed_posts (
  n int primary key, status text, scope text, vis text, chapters int[], pinned boolean, author text, reviewer text,
  note text, requested boolean, approver text, title_en text, title_bg text, has_bg boolean
);
insert into seed_posts values
  (1,  'published', 'national',      'all_members', '{}',    true,  'u-national-officer', null,    null, false, null,      'National gathering announced', 'Обявена е национална среща', true),
  (2,  'published', 'national',      'leadership',  '{}',    false, 'u-national-officer', null,    null, false, null,      'Leadership briefing', 'Информация за ръководствата', true),
  (3,  'published', 'multi_chapter', 'all_members', '{1,2}', false, 'u-advisor',          null,    null, false, null,      'Joint evening of ch-1 and ch-2', 'Обща вечер на две обители', true),
  (4,  'published', 'europe',        'all_members', '{}',    false, 'u-national-officer', null,    null, false, null,      'News from DeMolay Europe', 'Новини от ДеМолай Европа', true),
  (5,  'published', 'chapter',       'all_members', '{1}',   true,  'u-s12',              null,    null, false, null,      'Chapter calendar for the season', 'Календар на обителта за сезона', true),
  (6,  'published', 'chapter',       'all_members', '{1}',   false, 'u-officer',          'u-s12', null, true,  'u-s12',   'Food drive', 'Кампания за храна', true),
  (7,  'published', 'chapter',       'all_members', '{1}',   false, 'u-s03',              'u-s12', null, true,  null,      'Hike to the hut', 'Поход до хижата', true),
  (8,  'published', 'chapter',       'leadership',  '{1}',   false, 'u-s01',              null,    null, false, null,      'Officers planning notes', 'Бележки за плановете на офицерите', true),
  (9,  'published', 'chapter',       'all_members', '{2}',   false, 'u-p01',              null,    null, false, null,      'Chapter 2 spring meeting', 'Пролетна среща на втората обител', true),
  (10, 'published', 'chapter',       'all_members', '{3}',   false, 'u-admin',            null,    null, false, null,      'Chapter 3 sea evening', 'Морска вечер на третата обител', true),
  (11, 'published', 'chapter',       'all_members', '{4}',   false, 'u-admin',            null,    null, false, null,      'Chapter 4 open day', 'Ден на отворените врати на четвъртата обител', true),
  (12, 'draft',     'chapter',       'all_members', '{1}',   false, 'u-s03',              null,    null, false, null,      'Draft without a Bulgarian version', 'x', false),
  (13, 'draft',     'chapter',       'all_members', '{1}',   false, 'u-officer',          'u-s12', 'Please add the date and the place.', false, null, 'Returned draft', 'Върната чернова', true),
  (14, 'submitted', 'chapter',       'all_members', '{1}',   false, 'u-s03',              null,    null, true,  null,      'Minor submission for the public site', 'Заявка от младеж за публичния сайт', true),
  (15, 'submitted', 'chapter',       'all_members', '{1}',   false, 'u-officer',          null,    null, false, null,      'Secretary submission', 'Заявка от секретаря', true),
  (16, 'submitted', 'national',      'all_members', '{}',    false, 'x-nat-officer',      null,    null, false, null,      'National submission', 'Национална заявка', true),
  (17, 'archived',  'chapter',       'all_members', '{1}',   false, 'u-officer',          null,    null, false, null,      'Archived chapter note', 'Архивирана бележка на обителта', true),
  (18, 'archived',  'national',      'all_members', '{}',    false, 'u-national-officer', null,    null, false, null,      'Archived national note', 'Архивирана национална бележка', true),
  (19, 'draft',     'chapter',       'all_members', '{1}',   false, 'u-s03',              null,    null, false, null,      'Complete draft ready to submit', 'Пълна чернова, готова за подаване', true);

insert into public.posts (id, status, audience_scope, audience_visibility, chapter_ids, chapter_id, pinned, author_id, reviewer_id,
                          review_note, public_requested, public_approved_by, public_approved_at, public_slug,
                          submitted_at, published_at, archived_at, created_at, updated_at)
select pg_temp.pid(s.n), s.status, s.scope, s.vis,
       coalesce((select array_agg(pg_temp.ch(c) order by c) from unnest(s.chapters) c), '{}'::uuid[]),
       case when s.scope = 'chapter' then pg_temp.ch(s.chapters[1]) end,
       s.pinned, tests.uid(s.author), case when s.reviewer is null then null else tests.uid(s.reviewer) end,
       s.note, s.requested, null, null, null,
       case when s.status in ('submitted') then timestamptz '2026-05-25 09:00+00' end,
       case when s.status in ('published', 'archived') then timestamptz '2026-05-01 10:00+00' + s.n * interval '1 day' end,
       case when s.status = 'archived' then timestamptz '2026-05-28 09:00+00' end,
       timestamptz '2026-04-30 10:00+00' + s.n * interval '1 hour',
       timestamptz '2026-05-26 10:00+00' + s.n * interval '1 minute'
  from seed_posts s;

-- translations: complete in both languages except the cases above (post 12 has a title only in English)
insert into public.post_translations (post_id, locale, title, summary, body, state, updated_at)
select pg_temp.pid(s.n), 'en', s.title_en, 'Summary: ' || s.title_en, 'Body of the announcement "' || s.title_en || '" (fictional demo text).',
       case when s.n = 12 then 'needs_review' else 'reviewed' end, timestamptz '2026-05-26 10:00+00'
  from seed_posts s;
insert into public.post_translations (post_id, locale, title, summary, body, state, updated_at)
select pg_temp.pid(s.n), 'bg', s.title_bg, 'Резюме: ' || s.title_bg, 'Текст на съобщението „' || s.title_bg || '“ (измислен демо текст).',
       'reviewed', timestamptz '2026-05-26 10:00+00'
  from seed_posts s where s.has_bg;

-- the public sign-off is written after the translations (inserting a translation of a published,
-- requested post clears it, finding C2); the slug is the English title plus 6 hex digits of the id
update public.posts p
   set public_approved_by = tests.uid(s.approver), public_approved_at = timestamptz '2026-05-20 12:00+00',
       public_slug = trim(both '-' from regexp_replace(lower(s.title_en), '[^a-z0-9]+', '-', 'g')) || '-' || left(replace(p.id::text, '-', ''), 6)
  from seed_posts s
 where s.n = (select n from seed_posts q where pg_temp.pid(q.n) = p.id) and s.approver is not null and pg_temp.pid(s.n) = p.id;

-- national pinned post with two attachments (metadata only)
insert into public.post_attachments (id, post_id, position, name, file_type, size_bytes) values
  ('d0d00000-0000-4000-8000-000000000001', pg_temp.pid(1), 0, 'agenda.pdf', 'pdf', 120000),
  ('d0d00000-0000-4000-8000-000000000002', pg_temp.pid(1), 1, 'map.png', 'png', 480000);

-- photos: the Europe post has two, the hike has one; the storage objects are stubs
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('post-photos', pg_temp.pid(4)::text || '/f0f00000-0000-4000-8000-000000000001.jpg', tests.uid('u-national-officer')::text, '{"mimetype":"image/jpeg","size":120000}'),
  ('post-photos', pg_temp.pid(4)::text || '/f0f00000-0000-4000-8000-000000000002.png', tests.uid('u-national-officer')::text, '{"mimetype":"image/png","size":90000}'),
  ('post-photos', pg_temp.pid(7)::text || '/f0f00000-0000-4000-8000-000000000003.webp', tests.uid('u-s03')::text, '{"mimetype":"image/webp","size":60000}');
insert into public.post_photos (id, post_id, position, storage_path, mime_type, size_bytes, width, height, alt_en, alt_bg) values
  ('f0f00000-0000-4000-8000-000000000001', pg_temp.pid(4), 0, pg_temp.pid(4)::text || '/f0f00000-0000-4000-8000-000000000001.jpg', 'image/jpeg', 120000, 800, 600, 'Delegates at the opening', 'Делегати на откриването'),
  ('f0f00000-0000-4000-8000-000000000002', pg_temp.pid(4), 1, pg_temp.pid(4)::text || '/f0f00000-0000-4000-8000-000000000002.png', 'image/png', 90000, 640, 480, 'The conference hall', 'Залата на конференцията'),
  ('f0f00000-0000-4000-8000-000000000003', pg_temp.pid(7), 0, pg_temp.pid(7)::text || '/f0f00000-0000-4000-8000-000000000003.webp', 'image/webp', 60000, 640, 480, 'The group on the trail', 'Групата по пътеката');

-- related links and reads
insert into public.post_related (post_id, related_post_id, position) values
  (pg_temp.pid(5), pg_temp.pid(6), 0),
  (pg_temp.pid(6), pg_temp.pid(5), 0),
  (pg_temp.pid(6), pg_temp.pid(8), 1);
insert into public.post_reads (post_id, user_id, read_at) values
  (pg_temp.pid(5), tests.uid('u-member'), timestamptz '2026-05-27 10:00+00'),
  (pg_temp.pid(1), tests.uid('u-s08'), timestamptz '2026-05-27 11:00+00'),
  (pg_temp.pid(6), tests.uid('u-officer'), timestamptz '2026-05-27 12:00+00');

-- lint registration (domain and a one-line reason are mandatory)
insert into tests.lint_allow (kind, name, domain, reason) values
  ('policy_helper', 'app.can_post', 'content', 'Permission check on a post audience; called from the policy helper and the RPCs, row-bound like can_view_post_row.'),
  ('policy_helper', 'app.can_view_post_row', 'content', 'The posts policy: the status branch needs the row itself (status, audience, author).'),
  ('policy_helper', 'app.post_storage_can', 'content', 'Storage policy of the post-photos bucket: evaluated per object name on a small bucket.'),
  ('per_row_policy_helper', 'app.can_view_post_row', 'content', 'posts is a small editorial table (hundreds of rows); a set-based form would duplicate the audience rules of the RPC gate.'),
  ('anon_object', 'public.public_posts', 'content', 'Public news page: signed-off, all-members posts with an explicit identity-free column list.');

-- audited RPC registry: one row per audited RPC, each on its own post so the rows are independent
insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('create_post', 'post.created', 'u-officer',
   '{"p_input":{"translations":{"en":{"title":"Registry post","summary":"","body":""}},"audience":{"scope":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"],"visibility":"all_members"},"pinned":false,"attachments":[],"relatedIds":[],"photos":[],"publicMirror":false}}'),
  ('update_post', 'post.updated', 'u-officer',
   '{"p_id":"a0130000-0000-4000-8000-000000000013","p_input":{"translations":{"en":{"title":"Returned draft edited","summary":"Summary","body":"Body"},"bg":{"title":"Върната чернова","summary":"Резюме","body":"Текст"}},"audience":{"scope":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"],"visibility":"all_members"},"pinned":false,"attachments":[],"relatedIds":[],"photos":[],"publicMirror":false}}'),
  ('submit_post', 'post.submitted', 'u-s03', '{"p_id":"a0190000-0000-4000-8000-000000000019"}'),
  ('withdraw_post', 'post.withdrawn', 'u-officer', '{"p_id":"a0150000-0000-4000-8000-000000000015"}'),
  ('publish_post', 'post.published', 'u-national-officer', '{"p_id":"a0160000-0000-4000-8000-000000000016"}'),
  ('return_post', 'post.returned', 'u-s12', '{"p_id":"a0140000-0000-4000-8000-000000000014","p_note":"Please add the date and the place."}'),
  ('archive_post', 'post.archived', 'u-s12', '{"p_id":"a0050000-0000-4000-8000-000000000005"}'),
  ('restore_post', 'post.restored', 'u-s12', '{"p_id":"a0170000-0000-4000-8000-000000000017"}'),
  ('approve_post_public', 'post.public_approved', 'u-s12', '{"p_id":"a0070000-0000-4000-8000-000000000007"}'),
  ('set_post_translation', 'translation.updated', 'u-officer',
   '{"p_post_id":"a0120000-0000-4000-8000-000000000012","p_locale":"bg","p_title":"Чернова без български","p_summary":"Резюме","p_body":"Текст"}'),
  ('review_post_translation', 'translation.reviewed', 'u-s12', '{"p_post_id":"a0060000-0000-4000-8000-000000000006","p_locale":"en"}');

