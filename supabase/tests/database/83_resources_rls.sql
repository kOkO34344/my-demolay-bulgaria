-- Resources: who sees which row (table RLS, list_resources, get_resource), parity between the RLS set and
-- internal.resource_visible_to, locked accounts, and the uploader key set.
begin;
select plan(61);

select tests.set_now('2026-06-01 12:30:00+00');

create temp table rid on commit drop as
select m as mock, tests.uid(m) as id from unnest(array[
  'res-ritual-initiatory', 'res-welcome-guide', 'res-seven-virtues', 'res-ch1-welcome-pack', 'res-meeting-agenda-template',
  'res-minutes-template', 'res-ch1-term-calendar', 'res-event-planning-checklist', 'res-parents-day-guide', 'res-photo-guidelines',
  'res-code-of-conduct', 'res-privacy-policy', 'res-youth-protection', 'res-officer-handbook', 'res-public-speaking-slides',
  'res-advisor-training', 'res-membership-application', 'res-expense-claim', 'res-ch1-attendance-sheet', 'res-brand-guidelines',
  'res-logo-pack', 'res-presentation-template', 'res-officer-handbook-2024', 'res-ch1-ritual-study', 'res-ch1-officers-notes',
  'res-ch1-poster-s03', 'res-ch2-welcome-pack', 'res-ch1-old-calendar', 'res-ch2-old-calendar', 'res-ch3-old-notes']) m;
grant select on rid to public;

-- comma list of the mock ids a persona sees through a select on the table
create function pg_temp.seen(p text) returns text language sql as $$
  select coalesce(string_agg(r.mock, ',' order by r.mock), '')
    from jsonb_array_elements(tests.rows_as(p, 'select id from public.resources')) x
    join rid r on r.id = (x ->> 'id')::uuid
$$;
create function pg_temp.n(p text) returns int language sql as $$
  select jsonb_array_length(tests.rows_as(p, 'select id from public.resources'))
$$;
create function pg_temp.sees(p text, mock text) returns boolean language sql as $$
  select position(',' || mock || ',' in ',' || pg_temp.seen(p) || ',') > 0
$$;
-- ids visible through list_resources (archived included when the caller may see them)
create function pg_temp.listed(p text) returns text language sql as $$
  select coalesce(string_agg(r.mock, ',' order by r.mock), '')
    from jsonb_array_elements(tests.rows_as(p, 'select public.list_resources(null, ''all'', null, ''all'', null, true, 1, 100) as l') -> 0 -> 'l' -> 'items') x
    join rid r on r.id = (x ->> 'id')::uuid
$$;
create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare v_state text; v_msg text; v_hint text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_hint = pg_exception_hint;
    perform tests.reset();
    return v_state || '|' || v_msg || '|' || coalesce(v_hint, '');
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.keys_c(j jsonb) returns text[] language sql immutable as $$
  select array_agg(k order by k collate "C") from jsonb_object_keys(j) k
$$;

-- anon
select ok(tests.throws_code('anon', 'select * from public.resources', '42501'), 'anon cannot select resources');
select ok(tests.throws_code('anon', 'select * from public.resource_uploads', '42501'), 'anon cannot select resource_uploads');
select ok(tests.throws_code('anon', 'select * from public.resource_download_log', '42501'), 'anon cannot select resource_download_log');
select ok(tests.throws_code('anon', 'select * from public.resource_download_counts', '42501'), 'anon cannot select resource_download_counts');

-- fixture sanity
select is((select count(*)::int from public.resources), 30, '30 fixture resources');
select is((select count(*)::int from public.resource_download_counts), 30, 'one counter row per resource');

-- ordinary ch-1 minor
select is(pg_temp.n('u-member'), 21, 'u-member sees 16 national and 5 ch-1 rows');
select ok(pg_temp.sees('u-member', 'res-ritual-initiatory') and pg_temp.sees('u-member', 'res-ch1-welcome-pack') and pg_temp.sees('u-member', 'res-ch1-ritual-study'), 'u-member sees the national ritual, the ch-1 welcome pack and the ch-1 ritual');
select ok(not pg_temp.sees('u-member', 'res-minutes-template') and not pg_temp.sees('u-member', 'res-ch1-officers-notes') and not pg_temp.sees('u-member', 'res-advisor-training'), 'u-member does not see leadership rows');
select ok(not pg_temp.sees('u-member', 'res-officer-handbook-2024') and not pg_temp.sees('u-member', 'res-ch1-old-calendar'), 'u-member does not see archived rows');
select ok(not pg_temp.sees('u-member', 'res-ch2-welcome-pack'), 'u-member does not see ch-2 rows');
select is(pg_temp.err('u-member', format('select public.get_resource(%L)', tests.uid('res-minutes-template'))), 'PT404|dbCore.errors.notFound|', 'get_resource on a hidden id is PT404');
select is(pg_temp.err('u-member', format('select public.get_resource(%L)', gen_random_uuid())), 'PT404|dbCore.errors.notFound|', 'get_resource on a missing id is the same PT404');
select is(pg_temp.n('u-member'), (select count(*)::int from jsonb_array_elements(tests.rows_as('u-member', 'select public.list_resources(null, ''all'', null, ''all'', null, true, 1, 100) as l') -> 0 -> 'l' -> 'items')), 'list_resources returns exactly the rows RLS shows');
select is(jsonb_array_length(tests.rows_as('u-member', 'select resource_id from public.resource_download_counts')), 21, 'the counters are as visible as their resources');
select is(jsonb_array_length(tests.rows_as('u-member', 'select id from public.resource_uploads')), 0, 'u-member sees no upload reservations');
select is(jsonb_array_length(tests.rows_as('u-officer', 'select id from public.resource_uploads')), 5, 'u-officer sees only their own reservations');

-- other chapter, treasurer
select ok(not exists (select 1 from jsonb_array_elements(tests.rows_as('u-p01', 'select chapter_id from public.resources where chapter_id is not null')) x where x ->> 'chapter_id' = 'c0a00000-0000-4000-8000-000000000001'), 'u-p01 sees no ch-1 rows');
select ok(pg_temp.sees('u-p01', 'res-ch2-welcome-pack') and not pg_temp.sees('u-p01', 'res-ch2-old-calendar'), 'u-p01 sees the ch-2 row and not the archived one');
select is(pg_temp.n('u-treasurer'), 21, 'u-treasurer sees the 21 all-members rows of national and ch-1');
select ok(not pg_temp.sees('u-treasurer', 'res-ch1-officers-notes') and not pg_temp.sees('u-treasurer', 'res-minutes-template') and not pg_temp.sees('u-treasurer', 'res-officer-handbook-2024'), 'u-treasurer sees no leadership and no archived rows');

-- chapter officers
select ok(pg_temp.sees('u-officer', 'res-ch1-officers-notes') and pg_temp.sees('u-officer', 'res-minutes-template') and pg_temp.sees('u-officer', 'res-youth-protection'), 'u-officer sees leadership rows');
select ok(pg_temp.sees('u-officer', 'res-ch1-old-calendar') and not pg_temp.sees('u-officer', 'res-ch2-old-calendar') and not pg_temp.sees('u-officer', 'res-ch3-old-notes'), 'u-officer sees the archived ch-1 row only');
select ok(not pg_temp.sees('u-officer', 'res-officer-handbook-2024'), 'a chapter officer does not see archived national rows');
select ok(pg_temp.sees('u-advisor', 'res-ch1-old-calendar') and pg_temp.sees('u-advisor', 'res-ch1-officers-notes'), 'the ch-1 chairman sees archived and leadership rows of ch-1');
select ok(not pg_temp.sees('x-ch2-chairman', 'res-ch1-officers-notes') and not pg_temp.sees('x-ch2-chairman', 'res-ch1-old-calendar') and not pg_temp.sees('x-ch2-chairman', 'res-ch1-welcome-pack'), 'the ch-2 chairman sees no ch-1 rows');
select ok(pg_temp.sees('x-ch2-chairman', 'res-ch2-old-calendar') and not pg_temp.sees('x-ch2-chairman', 'res-ch3-old-notes'), 'the ch-2 chairman sees archived ch-2 rows only');
select is(pg_temp.err('x-ch2-chairman', format('select public.get_resource(%L)', tests.uid('res-ch1-old-calendar'))), 'PT404|dbCore.errors.notFound|', 'the ch-2 chairman gets PT404 for a ch-1 archived row');
select ok(pg_temp.sees('x-multi', 'res-ch1-old-calendar') and not pg_temp.sees('x-multi', 'res-ch3-old-notes'), 'x-multi sees the archived ch-1 row and not ch-3');
select is(pg_temp.sees('x-multi', 'res-ch2-old-calendar'), false, 'x-multi holds the documents bundle in ch-1 only, so no archived ch-2 row');

-- national roles
select is(pg_temp.n('u-admin'), 30, 'the sysadmin sees all 30 rows, archived included');
select is(pg_temp.n('x-nat-officer'), 30, 'the national secretary sees all 30 rows');
select ok(pg_temp.sees('u-national-officer', 'res-officer-handbook-2024') and not pg_temp.sees('u-national-officer', 'res-ch1-old-calendar') and not pg_temp.sees('u-national-officer', 'res-ch2-old-calendar'), 'the national coordinator (national_only) sees archived national rows and no archived chapter rows');
select ok(pg_temp.sees('u-national-officer', 'res-ritual-initiatory') and pg_temp.sees('u-national-officer', 'res-minutes-template'), 'the national coordinator sees national rituals and leadership rows');
select ok(pg_temp.sees('u-national-officer', 'res-ch1-welcome-pack') and pg_temp.sees('u-national-officer', 'res-ch2-welcome-pack'), 'the national coordinator reads all-members rows of every chapter (resource.read at national scope)');

-- parents
select ok(pg_temp.sees('u-par1', 'res-ritual-initiatory') and pg_temp.sees('u-par1', 'res-ch1-welcome-pack') and pg_temp.sees('u-par1', 'res-welcome-guide'), 'a linked parent sees all-members rows and rituals');
select ok(not pg_temp.sees('u-par1', 'res-minutes-template') and not pg_temp.sees('u-par1', 'res-ch1-officers-notes') and not pg_temp.sees('u-par1', 'res-ch1-old-calendar'), 'a linked parent sees no leadership and no archived rows');

-- locked accounts: nothing, and every RPC refuses
select is(pg_temp.n('u-s11'), 0, 'a pending member sees no rows');
select is(pg_temp.n('u-s10'), 0, 'a suspended member sees no rows');
select is(pg_temp.n('x-expelled'), 0, 'an expelled member sees no rows');
select is(pg_temp.n('x-locked-suspended') + pg_temp.n('x-locked-pending') + pg_temp.n('x-locked-expelled'), 0, 'locked users that hold a role see no rows');
select is(pg_temp.err('u-s11', 'select public.list_resources()'), 'PT403|dbCore.errors.forbidden|account_inactive', 'list_resources refuses a pending member');
select is(pg_temp.err('u-s10', format('select public.get_resource(%L)', tests.uid('res-welcome-guide'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'get_resource refuses a suspended member');
select is(pg_temp.err('x-expelled', format('select public.request_resource_download(%L)', tests.uid('res-welcome-guide'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'request_resource_download refuses an expelled member');
select is(pg_temp.err('x-locked-suspended', 'select public.begin_resource_upload(null, ''a.pdf'', ''pdf'', 10)'), 'PT403|dbCore.errors.forbidden|account_inactive', 'a suspended secretary cannot start an upload');
select is(pg_temp.err('x-locked-pending', format('select public.archive_resource(%L)', tests.uid('res-ch1-welcome-pack'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'a pending secretary cannot archive');
select is(pg_temp.err('x-locked-expelled', format('select public.update_resource(%L, ''{}'')', tests.uid('res-ch1-welcome-pack'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'an expelled secretary cannot update');
select is(pg_temp.err('u-s11', format('select public.create_resource(%L, ''{}'')', gen_random_uuid())), 'PT403|dbCore.errors.forbidden|account_inactive', 'a pending member cannot create');
select is(pg_temp.err('u-s11', format('select public.restore_resource(%L)', tests.uid('res-ch1-old-calendar'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'a pending member cannot restore');

-- list filters
select is(jsonb_array_length(tests.rows_as('u-member', 'select public.list_resources(''rituals'') as l') -> 0 -> 'l' -> 'items'), 2, 'list_resources filters by category');
select is((tests.rows_as('u-member', 'select public.list_resources(null, ''bg'', null, ''chapter'') as l') -> 0 -> 'l' ->> 'total')::int, 5, 'language bg and scope chapter: five ch-1 rows');
select is((tests.rows_as('u-member', 'select public.list_resources(null, ''all'', ''100%'') as l') -> 0 -> 'l' ->> 'total')::int, 0, 'a percent sign in the search is escaped');
select is((tests.rows_as('u-member', 'select public.list_resources(null, ''all'', ''Welcome PACK'') as l') -> 0 -> 'l' ->> 'total')::int, 1, 'search matches titles case-insensitively (the ch-1 welcome pack)');
select is((tests.rows_as('u-member', 'select public.list_resources(null, ''all'', null, ''all'', null, false, 2, 5) as l') -> 0 -> 'l' ->> 'total')::int, 21, 'total ignores the page');
select is(jsonb_array_length(tests.rows_as('u-member', 'select public.list_resources(null, ''all'', null, ''all'', null, false, 2, 5) as l') -> 0 -> 'l' -> 'items'), 5, 'pages hold page_size items');
select is(jsonb_array_length(tests.rows_as('u-member', 'select public.list_resources(null, ''all'', null, ''all'', null, false, 1, 1000) as l') -> 0 -> 'l' -> 'items'), 21, 'page_size is capped at 100');
select is(pg_temp.listed('u-officer') = pg_temp.seen('u-officer'), true, 'u-officer: list_resources(include archived) equals the table');

-- parity between RLS and internal.resource_visible_to, per persona and resource
create function pg_temp.parity_diff(p text) returns int language sql as $$
  select count(*)::int from (
    select (x ->> 'id')::uuid as id from jsonb_array_elements(tests.rows_as(p, 'select id from public.resources')) x) a
  full join (select r.id from public.resources r
              where internal.resource_visible_to(tests.uid(p), r.chapter_id, r.status, r.category, r.visibility, internal.now())) b on a.id = b.id
  where a.id is null or b.id is null
$$;
select is((select sum(pg_temp.parity_diff(p))::int from unnest(array[
  'u-member', 'u-s03', 'u-s01', 'u-officer', 'u-advisor', 'u-treasurer', 'u-p01', 'x-ch2-chairman', 'x-multi', 'u-par1',
  'u-parent', 'u-national-officer', 'x-nat-officer', 'u-admin', 'u-s10', 'u-s11', 'x-expelled', 'x-locked-suspended',
  'x-locked-pending', 'x-locked-expelled', 'x-senior', 'x-adult-member']) p), 0, 'RLS and resource_visible_to agree for every persona and fixture resource');

-- uploader exposes exactly {id, displayName, avatarUrl}
select is(pg_temp.keys_c(tests.rows_as('u-member', format('select public.get_resource(%L) as r', tests.uid('res-ch1-poster-s03'))) -> 0 -> 'r' -> 'uploader'),
  array['avatarUrl', 'displayName', 'id'], 'the uploader of a resource uploaded by a minor holds exactly id, displayName and avatarUrl');
select is(tests.rows_as('u-member', format('select public.get_resource(%L) as r', tests.uid('res-ch1-poster-s03'))) -> 0 -> 'r' -> 'uploader' ->> 'id', tests.uid('u-s03')::text, 'the uploader is the minor');
select is(pg_temp.keys_c(tests.rows_as('u-member', format('select public.get_resource(%L) as r', tests.uid('res-ch1-poster-s03'))) -> 0 -> 'r'),
  array['archivedAt', 'category', 'chapterId', 'chapterName', 'createdAt', 'downloadCount', 'fileName', 'fileSize', 'fileType', 'id', 'language',
        'status', 'translationStatus', 'translations', 'updatedAt', 'uploadedBy', 'uploader', 'version', 'visibility'],
  'get_resource returns exactly the ResourceView keys');

select * from finish();
rollback;
