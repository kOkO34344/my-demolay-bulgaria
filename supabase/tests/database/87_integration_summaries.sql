-- Integration (M3.7), chapter_summaries: who sees which chapters, every count recomputed independently,
-- the 30-day window, the activity timestamp, and the privacy of the result (counts, names and one
-- timestamp only).
begin;
select plan(45);

select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare
  s text; m text; h text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics s = returned_sqlstate, m = message_text, h = pg_exception_hint;
    perform tests.reset();
    return concat_ws('|', s, m, nullif(h, ''));
  end;
  perform tests.reset();
  return 'ok';
end $$;
create function pg_temp.sum(p text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select public.chapter_summaries() as r') -> 0 -> 'r'
$$;
-- the chapter numbers (1..5) of the visible summaries
create function pg_temp.chs(p text) returns text[] language sql as $$
  select coalesce(array_agg(right(i ->> 'chapterId', 1) order by i ->> 'chapterId'), '{}') from jsonb_array_elements(pg_temp.sum(p) -> 'items') i
$$;
create function pg_temp.item(p text, n int) returns jsonb language sql as $$
  select i from jsonb_array_elements(pg_temp.sum(p) -> 'items') i where i ->> 'chapterId' = 'c0a00000-0000-4000-8000-00000000000' || n
$$;

-- ---- who sees what ---------------------------------------------------------------------------------------------------------------------
select is(pg_temp.chs('u-s12'), array['1'], 'u-s12 gets exactly chapter 1');
select is(pg_temp.chs('x-ch2-chairman'), array['2'], 'x-ch2-chairman gets exactly chapter 2');
select is(pg_temp.chs('x-multi'), array['1', '2'], 'x-multi gets chapters 1 and 2');
select is(pg_temp.chs('u-officer'), array['1'], 'u-officer gets chapter 1');
select is(pg_temp.chs('u-s03'), array['1'], 'u-s03 (ch_jc) holds chapter.directory.read and gets chapter 1');
select is(pg_temp.chs('u-treasurer'), array['1'], 'u-treasurer holds it too and gets chapter 1');
select is(pg_temp.chs('x-nat-officer'), array['1', '2', '3', '4', '5'], 'x-nat-officer gets every chapter');
select is(pg_temp.chs('u-national-officer'), array['1', '2', '3', '4', '5'], 'u-national-officer gets every chapter');
select is(pg_temp.chs('u-admin'), array['1', '2', '3', '4', '5'], 'u-admin gets every chapter');
select is(pg_temp.err('u-member', 'select public.chapter_summaries()'), 'PT403|integration.errors.forbidden|permission_denied', 'u-member holds no chapter.directory.read');
select is(pg_temp.err('u-s05', 'select public.chapter_summaries()'), 'PT403|integration.errors.forbidden|permission_denied', 'u-s05 is refused');
select is(pg_temp.err('u-par1', 'select public.chapter_summaries()'), 'PT403|integration.errors.forbidden|permission_denied', 'u-par1 is refused');
select is(pg_temp.err('x-adult-member', 'select public.chapter_summaries()'), 'PT403|integration.errors.forbidden|permission_denied', 'an ordinary adult member is refused');
select ok(tests.throws_code('anon', 'select public.chapter_summaries()', '42501'), 'anon is refused');
select is((select count(*)::int from unnest(array['u-s10', 'u-s11', 'x-expelled', 'x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p
            where pg_temp.err(p, 'select public.chapter_summaries()') <> 'PT403|integration.errors.forbidden|account_inactive'), 0, 'suspended, pending, expelled and locked role holders get account_inactive');
select is((pg_temp.sum('u-s12') ->> 'total')::int, 1, 'total counts the items');

-- ---- the numbers of chapter 1, recomputed -----------------------------------------------------------------------------------------------------
create temp table ch1 as select pg_temp.item('u-s12', 1) as j;
select is((select (j ->> 'memberCount')::int from ch1), (select count(*)::int from public.members where chapter_id = 'c0a00000-0000-4000-8000-000000000001' and member_type <> 'parent'), 'memberCount: members of the chapter that are not parents, in any status');
select is((select (j ->> 'activeMemberCount')::int from ch1), (select count(*)::int from public.members where chapter_id = 'c0a00000-0000-4000-8000-000000000001' and member_type <> 'parent' and status = 'active'), 'activeMemberCount: the active ones');
select cmp_ok((select (j ->> 'memberCount')::int from ch1), '>', (select (j ->> 'activeMemberCount')::int from ch1), 'a suspended or pending member is counted in memberCount only');
select is((select (j ->> 'leaderCount')::int from ch1),
  (select count(*)::int from public.members m
    where m.chapter_id = 'c0a00000-0000-4000-8000-000000000001' and m.member_type <> 'parent' and m.status = 'active'
      and (internal.can_for(m.user_id, 'translation.create', jsonb_build_object('chapterId', m.chapter_id), internal.now())
           or internal.can_for(m.user_id, 'event.create', jsonb_build_object('chapterId', m.chapter_id), internal.now()))), 'leaderCount: active members that hold an office that writes posts, or may create events (the port of isLeadershipFor)');
select cmp_ok((select (j ->> 'leaderCount')::int from ch1), '>=', 4, 'the chapter has leaders (the minor holding ch_jc is one)');
select is((select (j ->> 'upcomingEventCount')::int from ch1), (select count(*)::int from public.events where chapter_id = 'c0a00000-0000-4000-8000-000000000001' and status = 'published' and starts_at >= internal.now()), 'upcomingEventCount');
select is((select (j ->> 'publishedAnnouncementCount30d')::int from ch1), (select count(*)::int from public.posts where 'c0a00000-0000-4000-8000-000000000001' = any (chapter_ids) and status = 'published' and published_at >= internal.now() - interval '30 days'), 'publishedAnnouncementCount30d');
select is((select (j ->> 'pendingApprovalCount')::int from ch1),
  (select count(*)::int from public.posts where 'c0a00000-0000-4000-8000-000000000001' = any (chapter_ids) and status = 'submitted')
  + (select count(*)::int from public.events where chapter_id = 'c0a00000-0000-4000-8000-000000000001' and status = 'draft'), 'pendingApprovalCount: submitted posts plus draft events');
select is((select (j ->> 'pendingApprovalCount')::int from ch1),
  (internal.post_counts('c0a00000-0000-4000-8000-000000000001') ->> 'submitted')::int + (internal.event_counts('c0a00000-0000-4000-8000-000000000001') ->> 'pending')::int, 'and equals submitted + pending of the two exported counters');
select is((select j ->> 'lastActivityAt' from ch1),
  internal.iso(greatest((select max(case when status = 'published' then published_at else updated_at end) from public.posts where 'c0a00000-0000-4000-8000-000000000001' = any (chapter_ids)),
                        (select max(updated_at) from public.events where chapter_id = 'c0a00000-0000-4000-8000-000000000001'))), 'lastActivityAt is the latest source timestamp');
select is((select j -> 'name' from ch1), (select internal.loc(name_en, name_bg) from public.chapters where id = 'c0a00000-0000-4000-8000-000000000001'), 'the name is localized');
select is((select j ->> 'status' from ch1), 'active', 'the status of the chapter');

-- every chapter, as the national holder
select is((select count(*)::int
             from jsonb_array_elements(pg_temp.sum('x-nat-officer') -> 'items') i
             join public.chapters c on c.id = (i ->> 'chapterId')::uuid
            where (i ->> 'memberCount')::int <> (select count(*) from public.members m where m.chapter_id = c.id and m.member_type <> 'parent')
               or (i ->> 'upcomingEventCount')::int <> (select count(*) from public.events e where e.chapter_id = c.id and e.status = 'published' and e.starts_at >= internal.now())
               or (i ->> 'publishedAnnouncementCount30d')::int <> (select count(*) from public.posts p where c.id = any (p.chapter_ids) and p.status = 'published' and p.published_at >= internal.now() - interval '30 days')), 0,
  'the counts of every chapter equal the independent recomputation');
select is(pg_temp.sum('x-nat-officer') -> 'items' -> 0 ->> 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'items are ordered by chapter id');

-- the 30-day window
select tests.set_now('2026-07-02T00:00:00Z');
select cmp_ok((pg_temp.item('u-s12', 1) ->> 'publishedAnnouncementCount30d')::int, '<', (select (j ->> 'publishedAnnouncementCount30d')::int from ch1), 'moving the clock by 31 days moves posts out of the 30-day count');
select is((pg_temp.item('u-s12', 1) ->> 'publishedAnnouncementCount30d')::int, (select count(*)::int from public.posts where 'c0a00000-0000-4000-8000-000000000001' = any (chapter_ids) and status = 'published' and published_at >= internal.now() - interval '30 days'), 'and equals the recomputation at the new time');
select cmp_ok((pg_temp.item('u-s12', 1) ->> 'upcomingEventCount')::int, '<', (select (j ->> 'upcomingEventCount')::int from ch1), 'events that started drop out of the upcoming count');
select tests.set_now('2026-06-01T00:00:00Z');

-- ---- a chapter with no content ----------------------------------------------------------------------------------------------------------------
insert into public.chapters (id, slug, name_en, name_bg, city_en, city_bg) values ('c0a00000-0000-4000-8000-000000000006', 'empty-chapter', 'Empty Chapter', 'Празна обител', 'Nowhere', 'Никъде');
select is(pg_temp.item('u-admin', 6) -> 'lastActivityAt', 'null'::jsonb, 'a chapter with no content has a null lastActivityAt');
select is((pg_temp.item('u-admin', 6) ->> 'memberCount') || '/' || (pg_temp.item('u-admin', 6) ->> 'leaderCount') || '/' || (pg_temp.item('u-admin', 6) ->> 'pendingApprovalCount'), '0/0/0', 'and zero counts');

-- ---- a draft of another author contributes a timestamp only -----------------------------------------------------------------------------------------
create temp table ch5 as select pg_temp.item('u-admin', 5) as j;
insert into public.posts (id, status, audience_scope, chapter_ids, chapter_id, author_id, created_at, updated_at)
values ('90000000-0000-4000-8000-000000000099', 'draft', 'chapter', array['c0a00000-0000-4000-8000-000000000005']::uuid[], 'c0a00000-0000-4000-8000-000000000005', tests.uid('u-admin'), '2026-06-01 00:00+00', '2026-06-01 00:00+00');
select is((pg_temp.item('u-admin', 5) ->> 'lastActivityAt'), '2026-06-01T00:00:00.000Z', 'a draft of another author moves lastActivityAt');
select is(pg_temp.item('u-admin', 5) - 'lastActivityAt', (select j - 'lastActivityAt' from ch5), 'and changes no count');
select is(pg_temp.item('u-s12', 5), null, 'the chairman of chapter 1 still does not see chapter 5');

-- ---- privacy -----------------------------------------------------------------------------------------------------------------------------------------
select is(tests.keys(pg_temp.sum('x-nat-officer') -> 'items' -> 0), array['activeMemberCount', 'chapterId', 'lastActivityAt', 'leaderCount', 'memberCount', 'name', 'pendingApprovalCount', 'publishedAnnouncementCount30d', 'status', 'upcomingEventCount'], 'the item key set equals CHAPTER_SUMMARY_FIELDS');
select is(tests.keys(pg_temp.sum('x-nat-officer')), array['items', 'total'], 'the result is {items, total}');
select is((select count(*)::int from regexp_matches(pg_temp.sum('x-nat-officer')::text, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') m
            where m[1] not in (select id::text from public.chapters)), 0, 'no uuid other than a chapter id leaves the function');
select is((select count(*)::int from regexp_matches(pg_temp.sum('x-nat-officer')::text, '@') m), 0, 'no e-mail address');
select is((select count(*)::int from public.members m where pg_temp.sum('x-nat-officer')::text ilike '%' || m.display_name_en || '%' or pg_temp.sum('x-nat-officer')::text ilike '%' || m.display_name_bg || '%'), 0, 'no member name');
create temp table before_hidden as select pg_temp.item('u-s12', 1) as j;
update public.members set status = 'suspended' where user_id = tests.uid('u-s09');
select is(pg_temp.item('u-s12', 1) - 'activeMemberCount' - 'leaderCount', (select j - 'activeMemberCount' - 'leaderCount' from before_hidden), 'a hidden minor changes only counts of active members');
select is((pg_temp.item('u-s12', 1) ->> 'activeMemberCount')::int, (select (j ->> 'activeMemberCount')::int from before_hidden) - 1, 'the active count drops by one');

select * from finish();
rollback;
