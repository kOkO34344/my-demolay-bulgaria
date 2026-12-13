-- Content notifications: who is told when a post is submitted, published, returned or awaits an adult.
-- Preferences are set only with tests.set_prefs, notifications asserted only with tests.notified.
begin;
select plan(22);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.input(p_scope text, p_ids text, p_vis text default 'all_members', p_mirror boolean default false) returns text language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', 'Notice board', 'summary', 'Short', 'body', 'Long text'),
      'bg', jsonb_build_object('title', 'Табло', 'summary', 'Кратко', 'body', 'Дълъг текст')),
    'audience', jsonb_build_object('scope', p_scope, 'chapterIds', p_ids::jsonb, 'visibility', p_vis),
    'pinned', false, 'attachments', '[]'::jsonb, 'relatedIds', '[]'::jsonb, 'photos', '[]'::jsonb, 'publicMirror', p_mirror)::text $$;
create function pg_temp.told(u text, k text) returns boolean language sql as $$ select tests.notified(tests.uid(u), k) $$;

-- in-app opt-out
select tests.set_prefs('u-s08', '{"categories":{"announcements":{"inApp":false,"email":false}}}');

-- submit ---------------------------------------------------------------------------------------------------------
select tests.rows_as('u-s03', format('select public.submit_post(%L) as r', pg_temp.pid(19)));
select ok(pg_temp.told('u-s12', 'messages.notifications.postSubmitted'), 'submit: the chairman (approve and publish) is told');
select ok(pg_temp.told('u-advisor', 'messages.notifications.postSubmitted'), 'submit: the other ch-1 chairman is told');
select ok(not pg_temp.told('u-s03', 'messages.notifications.postSubmitted'), 'submit: the actor is not told');
select ok(not pg_temp.told('u-officer', 'messages.notifications.postSubmitted'), 'submit: a secretary (no review rights) is not told');
select ok(not pg_temp.told('u-member', 'messages.notifications.postSubmitted'), 'submit: an ordinary member is not told');

-- return -----------------------------------------------------------------------------------------------------------
select tests.rows_as('u-s12', format('select public.return_post(%L, ''Please add the date.'') as r', pg_temp.pid(14)));
select ok(pg_temp.told('u-s03', 'messages.notifications.postReturned'), 'return: the author is told');
select ok(not pg_temp.told('u-s12', 'messages.notifications.postReturned'), 'return: the actor is not told');

-- publish, chapter audience ---------------------------------------------------------------------------------------
select tests.rows_as('u-s12', format('select public.publish_post(%L) as r', pg_temp.pid(15)));
select ok(pg_temp.told('u-officer', 'messages.notifications.postPublishedAuthor'), 'publish: a non-actor author is told in the approvals category');
select ok(pg_temp.told('u-member', 'messages.notifications.postPublished'), 'chapter post: a ch-1 member is told');
select ok(not pg_temp.told('u-officer', 'messages.notifications.postPublished'), 'chapter post: the author gets the author notification only');
select ok(not pg_temp.told('u-p01', 'messages.notifications.postPublished'), 'chapter post: a ch-2 member is not told');
select ok(not pg_temp.told('u-s08', 'messages.notifications.postPublished'), 'a member who opted out of announcements in-app is not told');
select ok(not pg_temp.told('u-s10', 'messages.notifications.postPublished'), 'a suspended member is not told');
select ok(not pg_temp.told('u-s11', 'messages.notifications.postPublished'), 'a pending member is not told');
select ok(not pg_temp.told('x-expelled', 'messages.notifications.postPublished'), 'an expelled member is not told');

-- publish, national audience ---------------------------------------------------------------------------------------
select tests.rows_as('u-national-officer', format('select public.publish_post(%L) as r', pg_temp.pid(16)));
select ok(pg_temp.told('u-member', 'messages.notifications.postPublished') and pg_temp.told('u-p01', 'messages.notifications.postPublished'), 'national post: readers of every chapter are told');
select ok(pg_temp.told('x-nat-officer', 'messages.notifications.postPublishedAuthor'), 'national post: the author is told as author');

-- leadership audience ---------------------------------------------------------------------------------------------------
select tests.rows_as('u-s12', format('select public.create_post(%L::jsonb) as r', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]', 'leadership')));
select tests.rows_as('u-s12', format('select public.publish_post(%L) as r', (select id from public.posts where author_id = tests.uid('u-s12') and audience_visibility = 'leadership' and status = 'draft')));
select ok(pg_temp.told('u-officer', 'messages.notifications.postPublished'), 'leadership post: the secretary is told (a second post to u-officer is counted by prefix)');
select ok(exists (select 1 from public.notifications n where n.user_id = tests.uid('u-officer') and n.link::text like '%/news/' || (select id from public.posts where author_id = tests.uid('u-s12') and audience_visibility = 'leadership')::text || '%'), 'leadership post: the notification links to the post');
select ok(not exists (select 1 from public.notifications n where n.user_id = tests.uid('u-member') and n.link::text like '%/news/' || (select id from public.posts where author_id = tests.uid('u-s12') and audience_visibility = 'leadership')::text || '%'), 'leadership post: an ordinary member is not told');

-- an awaiting-adult mirror ---------------------------------------------------------------------------------------------------
select tests.rows_as('u-s03', format('select public.create_post(%L::jsonb) as r', pg_temp.input('chapter', '["c0a00000-0000-4000-8000-000000000001"]', 'all_members', true)));
select tests.rows_as('u-s01', format('select public.publish_post(%L) as r', (select id from public.posts where author_id = tests.uid('u-s03') and public_requested and status = 'draft' and id <> pg_temp.pid(14))));
select ok(pg_temp.told('u-s12', 'messages.notifications.postPublicSignOff'), 'awaiting adult: an adult approver is told');
select ok(not pg_temp.told('u-s03', 'messages.notifications.postPublicSignOff'), 'awaiting adult: the minor author is not told to sign off');

select * from finish();
rollback;
