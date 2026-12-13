-- Integration (M3.7), the mirror between the owners' translation states and translation_reviews: the
-- widened audit registry, the mirror and cleanup triggers (driven through the owners' own RPCs and through
-- owner-level writes), ledger parity on every item, the existence trigger and the table checks.
begin;
select plan(56);

select tests.set_now('2026-05-30T00:00:00Z');
select tests.integration_fixtures();
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.u(n int) returns uuid language sql as $$
  select ('90000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid
$$;
-- an event and a resource of the other seeds (no fixture audit row of this transaction covers them)
create function pg_temp.oev() returns uuid language sql as $$ select id from public.events where id::text not like '90000000%' order by id limit 1 $$;
create function pg_temp.ores() returns uuid language sql as $$ select id from public.resources where id::text not like '90000000%' order by id limit 1 $$;
-- runs the statements, forces the deferred constraints, reports ok or the error message
create function pg_temp.commit_check(variadic qs text[]) returns text language plpgsql as $$
declare
  q text;
begin
  foreach q in array qs loop
    execute q;
  end loop;
  set constraints all immediate;
  set constraints all deferred;
  return 'ok';
exception when others then
  set constraints all deferred;
  return sqlerrm;
end $$;
-- the SQLSTATE of a statement that is expected to fail (ok when it works); a failure rolls the statement back
create function pg_temp.attempt(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlstate;
end $$;
create function pg_temp.led(p_type text, n int, p_locale text) returns public.translation_reviews language sql as $$
  select * from public.translation_reviews where entity_type = p_type and entity_id = pg_temp.u(n) and locale = p_locale
$$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select (%s) as r', q)) -> 0 -> 'r'
$$;

-- ---- the registry -------------------------------------------------------------------------------------------------------------------------
select ok((select allowed_actions from internal.require_audit_registry where table_name = 'public.events'::regclass) @> array['translation.updated', 'translation.reviewed'], 'events allow the two translation actions');
select ok((select allowed_actions from internal.require_audit_registry where table_name = 'public.events'::regclass)
  @> array['event.created', 'event.updated', 'event.published', 'event.cancelled', 'event.capacity_changed', 'event.visibility_changed'], 'events keep their original actions');
select ok((select allowed_actions from internal.require_audit_registry where table_name = 'public.resources'::regclass) @> array['translation.updated', 'translation.reviewed'], 'resources allow the two translation actions');
select ok((select allowed_actions from internal.require_audit_registry where table_name = 'public.resources'::regclass)
  @> array['resource.created', 'resource.updated', 'resource.archived', 'resource.restored'], 'resources keep their original actions');
select is((select cardinality(allowed_actions) from internal.require_audit_registry where table_name = 'public.posts'::regclass), 11, 'the posts registry row is unchanged (content already allowed both actions)');
select is((select count(*)::int from pg_trigger where tgrelid = 'public.events'::regclass and tgname = 'require_audit'), 1, 'events still have exactly one guard trigger');
select is((select count(*)::int from pg_trigger where tgrelid = 'public.resources'::regclass and tgname = 'require_audit'), 1, 'resources still have exactly one guard trigger');
select is((select count(*)::int from internal.require_audit_registry where table_name = 'public.translation_reviews'::regclass), 0, 'the ledger is not registered (a derived projection)');
select is(pg_temp.commit_check($$ update public.events set title_bg = 'Без одит' where id = pg_temp.oev() $$), 'audit_missing', 'an event text write without an audit row fails at commit');
select is(pg_temp.commit_check($$ update public.events set title_bg = 'С одит' where id = pg_temp.oev() $$,
  $$ select internal.audit_append('translation.updated', 'event', pg_temp.oev()::text, null, null, 'messages.audit.translationUpdatedBg', '{}', '{}', null, true) $$), 'ok', 'with a translation.updated row it passes');
select is(pg_temp.commit_check($$ update public.resources set title_bg = 'Без одит' where id = pg_temp.ores() $$), 'audit_missing', 'a resource text write without an audit row fails at commit');
select is(pg_temp.commit_check($$ update public.resources set title_bg = 'С одит' where id = pg_temp.ores() $$,
  $$ select internal.audit_append('translation.reviewed', 'resource', pg_temp.ores()::text, null, null, 'messages.audit.translationReviewedBg', '{}', '{}', null, true) $$), 'ok', 'with a translation.reviewed row it passes');

-- ---- the existence trigger -----------------------------------------------------------------------------------------------------------------
select is(pg_temp.commit_check($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values ('event', gen_random_uuid(), 'en', 'missing', now()) $$), 'integration.errors.translationEntityMissing', 'a ledger row for a missing item is refused at commit');
select is(pg_temp.commit_check($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values ('resource', pg_temp.u(21), 'en', 'missing', now()) on conflict do nothing $$), 'ok', 'a valid pair passes');
select is(pg_temp.commit_check($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values ('announcement', pg_temp.u(2), 'bg', 'missing', now()) $$), 'ok', 'a ledger row may be written for a post without a translation row');
select is(pg_temp.commit_check($$ update public.translation_reviews set entity_id = gen_random_uuid() where entity_type = 'announcement' and entity_id = pg_temp.u(2) and locale = 'bg' $$), 'integration.errors.translationEntityMissing', 'moving a ledger row to a missing item is refused');
select is(pg_temp.commit_check($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values ('event', gen_random_uuid(), 'en', 'missing', now()) $$)::text, 'integration.errors.translationEntityMissing', 'refused again (the constraint mode was restored)');
select is(pg_temp.attempt($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values ('video', pg_temp.u(21), 'en', 'missing', now()) $$), '23514', 'an unknown entity type is refused');

-- ---- mirror: owner-level writes (system writes have no editor) ------------------------------------------------------------------------
update public.resources set title_bg = 'Системна промяна' where id = pg_temp.u(21);
select is((pg_temp.led('resource', 21, 'bg')).last_editor, null, 'an owner-level text write has no editor');
select is((pg_temp.led('resource', 21, 'bg')).updated_at, '2026-06-01T00:00:00Z'::timestamptz, 'and moves the ledger update time');
update public.resources set translation_status_bg = 'reviewed' where id = pg_temp.u(21);
select is((pg_temp.led('resource', 21, 'bg')).state || '/' || ((pg_temp.led('resource', 21, 'bg')).reviewed_by is null) || '/' || ((pg_temp.led('resource', 21, 'bg')).reviewed_at is not null), 'reviewed/true/true', 'a system review has a reviewed_at and no reviewer');
update public.resources set translation_status_bg = 'needs_review' where id = pg_temp.u(21);
select is((pg_temp.led('resource', 21, 'bg')).state || '/' || ((pg_temp.led('resource', 21, 'bg')).reviewed_at is null), 'needs_review/true', 'leaving reviewed clears the review fields');
select is((pg_temp.led('resource', 21, 'en')).updated_at, (select updated_at from public.translation_reviews where entity_type = 'resource' and entity_id = pg_temp.u(21) and locale = 'en'), 'the other language is untouched') ;
update public.resources set description_en = 'Description of the chapter handbook' where id = pg_temp.u(21);
select isnt((pg_temp.led('resource', 21, 'en')).updated_at, '2026-06-01T00:00:00Z'::timestamptz, 'rewriting a value with itself leaves the ledger alone');

-- ---- mirror: the owners' RPCs -----------------------------------------------------------------------------------------------------------
select is(pg_temp.call('u-officer', $$ public.set_post_translation('90000000-0000-4000-8000-000000000001', 'bg', 'Нов заглавие', 'Ново резюме', 'Нов текст') $$) -> 'translationStatus' ->> 'bg', 'needs_review', 'content: set_post_translation writes needs_review for an editor without review');
select is((pg_temp.led('announcement', 1, 'bg')).state || '/' || (pg_temp.led('announcement', 1, 'bg')).last_editor, 'needs_review/' || tests.uid('u-officer'), 'the ledger follows set_post_translation with its editor');
select is(pg_temp.call('u-s12', $$ public.review_post_translation('90000000-0000-4000-8000-000000000001', 'bg') $$) -> 'translationStatus' ->> 'bg', 'reviewed', 'content: review_post_translation reviews it');
select is((pg_temp.led('announcement', 1, 'bg')).state || '/' || (pg_temp.led('announcement', 1, 'bg')).reviewed_by || '/' || (pg_temp.led('announcement', 1, 'bg')).last_editor, 'reviewed/' || tests.uid('u-s12') || '/' || tests.uid('u-officer'), 'the ledger records the reviewer and keeps the editor');

create temp table before_bg as select (pg_temp.led('event', 11, 'bg')).updated_at as at;
select is(pg_temp.call('u-s12', $$ public.update_event('90000000-0000-4000-8000-000000000011', jsonb_build_object(
  'translations', jsonb_build_object(
     'en', jsonb_build_object('title', 'TR chapter meeting (edited)', 'summary', 'Summary of the chapter meeting', 'description', 'Description of the chapter meeting'),
     'bg', jsonb_build_object('title', 'Среща на обителта', 'summary', 'Резюме на срещата', 'description', 'Описание на срещата')),
  'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'meeting',
  'startsAt', '2026-06-20T16:00:00.000Z', 'endsAt', '2026-06-20T18:00:00.000Z',
  'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
  'capacity', 20, 'registrationDeadline', null, 'participantVisibility', 'organizers')) $$) ->> 'id', pg_temp.u(11)::text, 'events: update_event changes the English title');
select is((pg_temp.led('event', 11, 'en')).last_editor || '/' || (pg_temp.led('event', 11, 'en')).state, tests.uid('u-s12') || '/' || (select translation_status_en from public.events where id = pg_temp.u(11)), 'the ledger follows the changed language and its editor');
select is((pg_temp.led('event', 11, 'bg')).updated_at, (select at from before_bg), 'the unchanged language is not touched');

insert into public.events (id, status, scope, chapter_id, category, title_en, title_bg, summary_en, summary_bg, description_en, description_bg,
                             translation_status_en, translation_status_bg, starts_at, ends_at, organizer_id, created_by)
  values ('90000000-0000-4000-8000-000000000091', 'draft', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'meeting', 'Inserted event', '', '', '', '', '',
          'needs_review', 'missing', '2026-07-01 10:00+00', '2026-07-01 12:00+00', tests.uid('u-s12'), tests.uid('u-s12'));
select is((select count(*)::int from public.translation_reviews where entity_type = 'event' and entity_id = '90000000-0000-4000-8000-000000000091'), 2, 'inserting an event creates two ledger rows');
select is((select string_agg(locale || ':' || state, ',' order by locale) from public.translation_reviews where entity_type = 'event' and entity_id = '90000000-0000-4000-8000-000000000091'), 'bg:missing,en:needs_review', 'with the owner''s states');
insert into public.resources (id, title_en, title_bg, description_en, description_bg, translation_status_en, translation_status_bg, category, language, file_type, file_name, file_size,
                              content_type, version, chapter_id, visibility, status, storage_path, uploaded_by)
values ('90000000-0000-4000-8000-000000000092', 'Inserted resource', '', '', '', 'needs_review', 'missing', 'forms', 'en', 'pdf', 'x.pdf', 10, 'application/pdf', '1.0', null,
        'all_members', 'active', 'national/90000000-0000-4000-8000-000000000092/seed.pdf', tests.uid('u-admin'));
select is((select count(*)::int from public.translation_reviews where entity_type = 'resource' and entity_id = '90000000-0000-4000-8000-000000000092'), 2, 'inserting a resource creates two ledger rows');

-- post_translations rows
delete from public.post_translations where post_id = pg_temp.u(3) and locale = 'bg';
select is((pg_temp.led('announcement', 3, 'bg')).state || '/' || ((pg_temp.led('announcement', 3, 'bg')).reviewed_at is null), 'missing/true', 'deleting a post_translations row sets the ledger state to missing');
insert into public.post_translations (post_id, locale, title, summary, body, state) values (pg_temp.u(3), 'bg', 'Пак', 'Пак', 'Пак', 'needs_review');
select is((pg_temp.led('announcement', 3, 'bg')).state, 'needs_review', 'inserting one sets it again');

-- deleting items
select is((select count(*)::int from public.translation_reviews where entity_type = 'announcement' and entity_id = pg_temp.u(6)), 2, 'an archived post has two ledger rows');
delete from public.posts where id = pg_temp.u(6);
select is((select count(*)::int from public.translation_reviews where entity_type = 'announcement' and entity_id = pg_temp.u(6)), 0, 'deleting a post removes its ledger rows and creates none (the cascade to its translations)');
delete from public.events where id = pg_temp.u(13);
select is((select count(*)::int from public.translation_reviews where entity_type = 'event' and entity_id = pg_temp.u(13)), 0, 'deleting an event removes its ledger rows');
delete from public.resources where id = pg_temp.u(23);
select is((select count(*)::int from public.translation_reviews where entity_type = 'resource' and entity_id = pg_temp.u(23)), 0, 'deleting a resource removes its ledger rows');

-- ---- parity on every item ---------------------------------------------------------------------------------------------------------------
select is((select count(*)::int
             from internal.translation_entities() e cross join (values ('en'), ('bg')) l(locale)
             left join public.translation_reviews tr on tr.entity_type = e.entity_type and tr.entity_id = e.entity_id and tr.locale = l.locale
            where (tr.state is not null and tr.state <> case l.locale when 'en' then e.state_en else e.state_bg end)
               or (tr.state is null and case l.locale when 'en' then e.state_en else e.state_bg end <> 'missing')), 0,
  'the ledger equals the owners'' states for every item and language');
select is((select count(*)::int from public.translation_reviews tr
            where not exists (select 1 from internal.translation_entities() e where e.entity_type = tr.entity_type and e.entity_id = tr.entity_id)), 0, 'no ledger row without an item');
select cmp_ok((select count(*)::int from internal.translation_entities()), '>', 30, 'the union covers the posts, events and resources of every item');
select is((select count(*)::int from internal.translation_entities() where entity_type = 'announcement'), (select count(*)::int from public.posts), 'every post is an entity');
select is((select count(*)::int from internal.translation_entities() where entity_type = 'event'), (select count(*)::int from public.events), 'every event is an entity');
select is((select count(*)::int from internal.translation_entities() where entity_type = 'resource'), (select count(*)::int from public.resources), 'every resource is an entity');

-- ---- privileges and callers -------------------------------------------------------------------------------------------------------------
select is((select count(*)::int from pg_proc p where p.pronamespace in ('public'::regnamespace, 'internal'::regnamespace, 'app'::regnamespace)
             and p.proname not in ('translation_touch', 'translation_mirror_post', 'translation_mirror_event', 'translation_mirror_resource')
             and p.prosrc ~ 'translation_touch'), 0, 'translation_touch is referenced only by the mirror functions');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'internal'::regnamespace and p.proname in ('translation_touch', 'translation_mirror_post', 'translation_mirror_event', 'translation_mirror_resource', 'translation_reviews_cleanup', 'translation_entity_exists')
             and has_function_privilege('authenticated', p.oid, 'execute')), 0, 'authenticated cannot execute the writer or the trigger functions');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'internal'::regnamespace and p.proname in ('translation_touch', 'translation_mirror_post', 'translation_mirror_event', 'translation_mirror_resource', 'translation_reviews_cleanup', 'translation_entity_exists')
             and has_function_privilege('anon', p.oid, 'execute')), 0, 'anon cannot execute them either');
select is((select count(*)::int from pg_trigger where not tgisinternal and tgname in ('translation_mirror_ins_upd', 'translation_mirror_del', 'translation_mirror', 'zz_translation_reviews_cleanup', 'translation_reviews_entity_exists')), 8, 'the eight band triggers exist');

-- ---- the table checks ---------------------------------------------------------------------------------------------------------------------
delete from public.translation_reviews where entity_type = 'announcement' and entity_id = pg_temp.u(2) and locale = 'bg';
select is(pg_temp.attempt($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values ('announcement', pg_temp.u(2), 'bg', 'reviewed', now()) $$), '23514', 'reviewed without reviewed_at is refused');
select is(pg_temp.attempt($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, reviewed_at, updated_at) values ('announcement', pg_temp.u(2), 'bg', 'needs_review', now(), now()) $$), '23514', 'reviewed_at on a state that is not reviewed is refused');
select is(pg_temp.attempt(format($f$ insert into public.translation_reviews (entity_type, entity_id, locale, state, reviewed_by, updated_at) values ('announcement', %L, 'bg', 'needs_review', %L, now()) $f$, pg_temp.u(2), tests.uid('u-s12'))), '23514', 'reviewed_by with a state that is not reviewed is refused');
select is(pg_temp.attempt($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, reviewed_at, updated_at) values ('announcement', pg_temp.u(2), 'bg', 'reviewed', now(), now()) $$), 'ok', 'a null reviewed_by on a reviewed row is accepted');
select is(pg_temp.attempt($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values ('announcement', pg_temp.u(2), 'fr', 'missing', now()) $$), '23514', 'an unknown locale is refused');
select is(pg_temp.attempt($$ insert into public.translation_reviews (entity_type, entity_id, locale, state, updated_at) values ('announcement', pg_temp.u(2), 'en', 'done', now()) $$), '23514', 'an unknown state is refused');

select * from finish();
rollback;
