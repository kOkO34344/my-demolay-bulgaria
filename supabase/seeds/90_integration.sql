-- Integration fixtures (M3.7): twelve translatable items that exercise every state of the translation
-- queue, the four-eyes rule and the frozen (archived or cancelled) items, plus the tests.lint_allow and
-- tests.audited_rpcs rows of this band. Fictional only. Fixed uuids 90000000-0000-4000-8000-0000000000NN;
-- the fixed clock of the tests is 2026-06-01, every date below is earlier.
--
-- The items are NOT inserted by the seed. Several domain suites (81 to 83) count the posts, events and
-- resources they can see, so extra permanent rows would change their results. The 87_integration_* files
-- create the items inside their own transaction with `select tests.integration_fixtures()` (rolled back
-- with it). The function also writes one system audit row per item, which satisfies the commit-time
-- guards of the three source tables for these ids.
--   01 tr-post-ch1-live      ch-1 post, published: en reviewed, bg needs_review (bg last edited by u-officer)
--   02 tr-post-ch1-bgmissing ch-1 post, draft: en reviewed, bg missing (no row)
--   03 tr-post-national      national post, published: en and bg reviewed
--   04 tr-post-multi         ch-1 + ch-2 post, published: en and bg needs_review
--   05 tr-post-public        ch-1 post, published, public sign-off set: en and bg reviewed
--   06 tr-post-archived      ch-1 post, archived (frozen)
--   11 tr-event-ch1          ch-1 event, published: en reviewed, bg needs_review (bg last edited by u-s12)
--   12 tr-event-national     national event, draft: en complete, bg incomplete (missing)
--   13 tr-event-cancelled    ch-1 event, cancelled (frozen)
--   21 tr-res-ch1            ch-1 resource, active: en reviewed, bg needs_review
--   22 tr-res-ch2            ch-2 resource, active: en reviewed, bg needs_review (cross-chapter negative)
--   23 tr-res-archived       ch-1 resource, archived (frozen)
-- Transaction-local gate: the deferred require_audit triggers run at COMMIT (see 30_content.sql).
set local dm.seeding = 'on';

create function tests.integration_fixtures() returns void language plpgsql as $fx$
begin
insert into public.posts (id, status, audience_scope, audience_visibility, chapter_ids, chapter_id, pinned, author_id, reviewer_id,
                          public_requested, public_approved_by, public_approved_at, public_slug,
                          submitted_at, published_at, archived_at, created_at, updated_at) values
  ('90000000-0000-4000-8000-000000000001', 'published', 'chapter', 'all_members', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'c0a00000-0000-4000-8000-000000000001', false, tests.uid('u-officer'), null,
   false, null, null, null, null, '2026-05-15 10:00+00', null, '2026-05-15 09:00+00', '2026-05-20 10:00+00'),
  ('90000000-0000-4000-8000-000000000002', 'draft', 'chapter', 'all_members', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'c0a00000-0000-4000-8000-000000000001', false, tests.uid('u-officer'), null,
   false, null, null, null, null, null, null, '2026-05-21 09:00+00', '2026-05-21 10:00+00'),
  ('90000000-0000-4000-8000-000000000003', 'published', 'national', 'all_members', '{}', null, false, tests.uid('u-national-officer'), null,
   false, null, null, null, null, '2026-05-10 10:00+00', null, '2026-05-10 09:00+00', '2026-05-10 10:00+00'),
  ('90000000-0000-4000-8000-000000000004', 'published', 'multi_chapter', 'all_members', array['c0a00000-0000-4000-8000-000000000001', 'c0a00000-0000-4000-8000-000000000002']::uuid[], null, false, tests.uid('u-national-officer'), null,
   false, null, null, null, null, '2026-05-18 10:00+00', null, '2026-05-18 09:00+00', '2026-05-18 10:00+00'),
  ('90000000-0000-4000-8000-000000000005', 'published', 'chapter', 'all_members', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'c0a00000-0000-4000-8000-000000000001', false, tests.uid('u-officer'), tests.uid('u-s12'),
   true, null, null, 'tr-public-post', null, '2026-05-12 10:00+00', null, '2026-05-12 09:00+00', '2026-05-12 10:00+00'),
  ('90000000-0000-4000-8000-000000000006', 'archived', 'chapter', 'all_members', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'c0a00000-0000-4000-8000-000000000001', false, tests.uid('u-officer'), null,
   false, null, null, null, null, '2026-04-01 10:00+00', '2026-05-02 10:00+00', '2026-04-01 09:00+00', '2026-05-02 10:00+00');

insert into public.post_translations (post_id, locale, title, summary, body, state, updated_at) values
  ('90000000-0000-4000-8000-000000000001', 'en', 'TR live post', 'Summary of the live post', 'Body of the live post', 'reviewed', '2026-05-20 10:00+00'),
  ('90000000-0000-4000-8000-000000000001', 'bg', 'Превод на жив пост', 'Резюме на живия пост', 'Текст на живия пост', 'needs_review', '2026-05-20 10:00+00'),
  ('90000000-0000-4000-8000-000000000002', 'en', 'TR draft post', 'Summary of the draft post', 'Body of the draft post', 'reviewed', '2026-05-21 10:00+00'),
  ('90000000-0000-4000-8000-000000000003', 'en', 'TR national post', 'Summary of the national post', 'Body of the national post', 'reviewed', '2026-05-10 10:00+00'),
  ('90000000-0000-4000-8000-000000000003', 'bg', 'Национален пост', 'Резюме на националния пост', 'Текст на националния пост', 'reviewed', '2026-05-10 10:00+00'),
  ('90000000-0000-4000-8000-000000000004', 'en', 'TR multi-chapter post', 'Summary of the multi-chapter post', 'Body of the multi-chapter post', 'needs_review', '2026-05-18 10:00+00'),
  ('90000000-0000-4000-8000-000000000004', 'bg', 'Пост за две обители', 'Резюме на поста за две обители', 'Текст на поста за две обители', 'needs_review', '2026-05-18 10:00+00'),
  ('90000000-0000-4000-8000-000000000005', 'en', 'TR public post', 'Summary of the public post', 'Body of the public post', 'reviewed', '2026-05-12 10:00+00'),
  ('90000000-0000-4000-8000-000000000005', 'bg', 'Публичен пост', 'Резюме на публичния пост', 'Текст на публичния пост', 'reviewed', '2026-05-12 10:00+00'),
  ('90000000-0000-4000-8000-000000000006', 'en', 'TR archived post', 'Summary of the archived post', 'Body of the archived post', 'reviewed', '2026-05-02 10:00+00'),
  ('90000000-0000-4000-8000-000000000006', 'bg', 'Архивиран пост', 'Резюме на архивирания пост', 'Текст на архивирания пост', 'reviewed', '2026-05-02 10:00+00');

insert into public.events (id, status, scope, chapter_id, category, title_en, title_bg, summary_en, summary_bg, description_en, description_bg,
                           translation_status_en, translation_status_bg, starts_at, ends_at, organizer_id, created_by,
                           cancelled_reason, cancelled_at, published_at, created_at, updated_at) values
  ('90000000-0000-4000-8000-000000000011', 'published', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'meeting',
   'TR chapter meeting', 'Среща на обителта', 'Summary of the chapter meeting', 'Резюме на срещата', 'Description of the chapter meeting', 'Описание на срещата',
   'reviewed', 'needs_review', '2026-06-20 16:00+00', '2026-06-20 18:00+00', tests.uid('u-s12'), tests.uid('u-s12'),
   null, null, '2026-05-10 10:00+00', '2026-05-10 09:00+00', '2026-05-22 10:00+00'),
  ('90000000-0000-4000-8000-000000000012', 'draft', 'national', null, 'conference',
   'TR national conference', 'Национална конференция', 'Summary of the national conference', '', 'Description of the national conference', '',
   'reviewed', 'missing', '2026-09-12 08:00+00', '2026-09-12 17:00+00', tests.uid('u-national-officer'), tests.uid('u-national-officer'),
   null, null, null, '2026-05-23 09:00+00', '2026-05-23 10:00+00'),
  ('90000000-0000-4000-8000-000000000013', 'cancelled', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'social',
   'TR cancelled evening', 'Отменена вечер', 'Summary of the cancelled evening', 'Резюме на отменената вечер', 'Description of the cancelled evening', 'Описание на отменената вечер',
   'reviewed', 'reviewed', '2026-05-30 16:00+00', '2026-05-30 18:00+00', tests.uid('u-s12'), tests.uid('u-s12'),
   'Fixture: the venue closed', '2026-05-20 10:00+00', '2026-05-05 10:00+00', '2026-05-05 09:00+00', '2026-05-20 10:00+00');

insert into public.resources (id, title_en, title_bg, description_en, description_bg, translation_status_en, translation_status_bg,
                              category, language, file_type, file_name, file_size, content_type, version, chapter_id, visibility, status,
                              storage_path, uploaded_by, created_at, updated_at, archived_at) values
  ('90000000-0000-4000-8000-000000000021', 'TR chapter handbook', 'Наръчник на обителта', 'Description of the chapter handbook', 'Описание на наръчника',
   'reviewed', 'needs_review', 'forms', 'both', 'pdf', 'tr-handbook.pdf', 1024, 'application/pdf', '1.0', 'c0a00000-0000-4000-8000-000000000001', 'all_members', 'active',
   'chapter/c0a00000-0000-4000-8000-000000000001/90000000-0000-4000-8000-000000000021/seed.pdf', tests.uid('u-officer'), '2026-05-01 10:00+00', '2026-05-24 10:00+00', null),
  ('90000000-0000-4000-8000-000000000022', 'TR chapter 2 handbook', 'Наръчник на втората обител', 'Description of the chapter 2 handbook', 'Описание на наръчника на втората обител',
   'reviewed', 'needs_review', 'forms', 'both', 'pdf', 'tr-handbook-2.pdf', 1024, 'application/pdf', '1.0', 'c0a00000-0000-4000-8000-000000000002', 'all_members', 'active',
   'chapter/c0a00000-0000-4000-8000-000000000002/90000000-0000-4000-8000-000000000022/seed.pdf', tests.uid('u-p01'), '2026-05-01 10:00+00', '2026-05-25 10:00+00', null),
  ('90000000-0000-4000-8000-000000000023', 'TR archived handbook', 'Архивиран наръчник', 'Description of the archived handbook', 'Описание на архивирания наръчник',
   'reviewed', 'reviewed', 'forms', 'both', 'pdf', 'tr-handbook-old.pdf', 1024, 'application/pdf', '0.9', 'c0a00000-0000-4000-8000-000000000001', 'all_members', 'archived',
   'chapter/c0a00000-0000-4000-8000-000000000001/90000000-0000-4000-8000-000000000023/seed.pdf', tests.uid('u-officer'), '2026-03-01 10:00+00', '2026-05-03 10:00+00', '2026-05-03 10:00+00');
insert into public.resource_download_counts (resource_id, download_count) values
  ('90000000-0000-4000-8000-000000000021', 0), ('90000000-0000-4000-8000-000000000022', 0), ('90000000-0000-4000-8000-000000000023', 0);

-- The sign-off is set after the translations: inserting text of a published, requested post clears it.
update public.posts set public_approved_by = tests.uid('u-s12'), public_approved_at = '2026-05-12 11:00+00'
 where id = '90000000-0000-4000-8000-000000000005';

-- The mirror triggers created the ledger rows with no editor (seeds are system writes). Set the editors
-- of the four-eyes fixtures and the update times as owner.
update public.translation_reviews set last_editor = tests.uid('u-officer')
 where entity_type = 'announcement' and entity_id = '90000000-0000-4000-8000-000000000001' and locale = 'bg';
update public.translation_reviews set last_editor = tests.uid('u-s12')
 where entity_type = 'event' and entity_id = '90000000-0000-4000-8000-000000000011' and locale = 'bg';

  -- one system audit row per item (the guards of posts, post_translations, events and resources)
  perform internal.audit_append('post.created', 'announcement', n::text, null, null, 'messages.audit.postCreated', '{}', '{}', null, true)
     from unnest(array['90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000003',
                       '90000000-0000-4000-8000-000000000004', '90000000-0000-4000-8000-000000000005', '90000000-0000-4000-8000-000000000006']) n;
  perform internal.audit_append('event.created', 'event', n::text, null, null, 'messages.audit.eventCreated', '{}', '{}', null, true)
     from unnest(array['90000000-0000-4000-8000-000000000011', '90000000-0000-4000-8000-000000000012', '90000000-0000-4000-8000-000000000013']) n;
  perform internal.audit_append('resource.created', 'resource', n::text, null, null, 'messages.audit.resourceCreated', '{}', '{}', null, true)
     from unnest(array['90000000-0000-4000-8000-000000000021', '90000000-0000-4000-8000-000000000022', '90000000-0000-4000-8000-000000000023']) n;
end $fx$;

-- Lint registration (domain and a one-line reason are mandatory).
insert into tests.lint_allow (kind, name, domain, reason) values
  ('policy_helper', 'app.can_translate_entity', 'integration', 'The ledger has at most two rows per translatable item (a few hundred rows in production) and holders of an all-chapter grant short-circuit through InitPlans.'),
  ('per_row_policy_helper', 'app.can_translate_entity', 'integration', 'The ledger has at most two rows per translatable item (a few hundred rows in production) and holders of an all-chapter grant short-circuit through InitPlans.'),
  ('policy_helper', 'app.can_see_translation_entity', 'integration', 'Uid-less invoker helper; it reads the three source tables under the caller''s RLS so visibility has one source of truth.');

-- Audited RPC registry: the two write RPCs, each on its own item of the resources seed (the chapter 1 welcome
-- pack, and the national officer handbook whose Bulgarian version awaits review). Neither is touched by the
-- resources registry rows (archive, restore, update).
insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('update_translation', 'translation.updated', 'u-officer',
   '{"p_entity_type":"resource","p_entity_id":"e359d668-1d20-1358-caa8-ecf528a14f87","p_locale":"bg","p_fields":{"title":"Пакет за добре дошли (редактиран)","description":"Описание на пакета за добре дошли"}}'),
  ('mark_translation_reviewed', 'translation.reviewed', 'x-nat-officer',
   '{"p_entity_type":"resource","p_entity_id":"dd755c21-afb9-5a78-3985-7a158aac30a6","p_locale":"bg"}');
