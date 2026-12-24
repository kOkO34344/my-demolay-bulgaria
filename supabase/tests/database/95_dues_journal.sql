-- Dues (M2f.7): the payments journal of the treasury (dues_payments_list) and the old-debts filter of the member table
-- (dues_members state 'legacy'). Seed payments: chapter 1 holds 990101, 990102 and 990109 (current) and 990107 (old debts);
-- chapter 2 holds 990120.
begin;
select plan(26);
select tests.set_now('2027-01-10T09:00:00Z');

create temp table j on commit drop as select
  tests.rows_as('u-admin', 'select public.dues_payments_list() r') -> 0 -> 'r' as all_national,
  tests.rows_as('u-treasurer', 'select public.dues_payments_list() r') -> 0 -> 'r' as chapter;

-- shape
select is(tests.keys((select all_national from j)), array['items','total','validCents'], 'journal keys');
select is(tests.keys((select all_national -> 'items' -> 0 from j)),
          array['amountCents','chapterId','chapterName','demId','displayName','id','ledger','method','personId','receiptNumber',
                'receiptState','receivedOn','recordedAt','reference','state'], 'journal row keys');
select ok(not ((select all_national -> 'items' -> 0 from j) ? 'note'), 'no free text in a journal row');

-- scope
select is((select (all_national ->> 'total')::int from j), 5, 'the sysadmin sees every payment');
select is((select (chapter ->> 'total')::int from j), 4, 'a chapter treasurer sees the own chapter only');
select ok(not exists (select 1 from jsonb_array_elements((select chapter -> 'items' from j)) x where x ->> 'demId' = '990120'),
          'and never a payment of another chapter');
select ok(tests.throws_code('u-treasurer', 'select public.dues_payments_list(''{"chapterId":"c0a00000-0000-4000-8000-000000000002"}'')', 'PT404'),
          'another chapter by filter is not found');
select ok(tests.throws_code('u-member', 'select public.dues_payments_list()', 'PT403'), 'a payer cannot read the journal');
select ok(tests.throws_code('anon', 'select public.dues_payments_list()', '42501') or tests.throws_code('anon', 'select public.dues_payments_list()', 'PT401'),
          'anon is refused');
select ok(not has_function_privilege('anon', 'public.dues_payments_list(jsonb,int,int)', 'execute'), 'anon holds no execute');

-- order, ledgers apart, receipts
select is((select all_national -> 'items' -> 0 ->> 'receivedOn' from j), '2027-01-08', 'newest first');
select is((select all_national -> 'validCents' ->> 'legacy' from j), '1500', 'old-debt payments summed apart');
select is((select all_national -> 'validCents' ->> 'current' from j), '7000', 'and current payments apart');
select is((select count(*)::int from jsonb_array_elements((select all_national -> 'items' from j)) x where x ->> 'receiptNumber' ~ '^DM-R-2027-[0-9]{6}$'), 5,
          'every row carries its receipt number');
select is((select x ->> 'personId' from jsonb_array_elements((select chapter -> 'items' from j)) x where x ->> 'demId' = '990109'),
          'd0e50000-0000-4000-8000-000000000109', 'a row links to the person ledger');

-- filters
select is((tests.rows_as('u-admin', 'select public.dues_payments_list(''{"method":"cash"}'') r') -> 0 -> 'r' ->> 'total')::int, 1, 'by method');
select is((tests.rows_as('u-admin', 'select public.dues_payments_list(''{"ledger":"legacy"}'') r') -> 0 -> 'r' ->> 'total')::int, 1, 'by ledger');
select is((tests.rows_as('u-admin', 'select public.dues_payments_list(''{"from":"2027-01-07","to":"2027-01-07"}'') r') -> 0 -> 'r' ->> 'total')::int, 2,
          'by date received');
select is((tests.rows_as('u-admin', 'select public.dues_payments_list(''{"state":"void"}'') r') -> 0 -> 'r' ->> 'total')::int, 0, 'by state');
select ok(tests.throws_code('u-admin', 'select public.dues_payments_list(''{"from":"2027-02-01","to":"2027-01-01"}'')', 'PT422'), 'to before from is refused');
select ok(tests.throws_code('u-admin', 'select public.dues_payments_list(''{"amount":1}'')', 'PT422'), 'an unknown filter is refused');

-- paging cap and no audit row
select is(jsonb_array_length(tests.rows_as('u-admin', 'select public.dues_payments_list(''{}'', 2, 1) r') -> 0 -> 'r' -> 'items'), 2, 'pages');
select is(jsonb_array_length(tests.rows_as('u-admin', 'select public.dues_payments_list(''{}'', 100000, 0) r') -> 0 -> 'r' -> 'items'), 5,
          'the limit is capped at DUES_PAGE_MAX, never refused');
create temp table a0 on commit drop as select count(*)::int as n from public.audit_log;
create temp table a1 on commit drop as select tests.rows_as('u-treasurer', 'select public.dues_payments_list() r') as r;
select is((select count(*)::int from public.audit_log), (select n from a0), 'reading the journal writes no audit row');

-- the old-debts filter of the member table
select is((tests.rows_as('u-admin', 'select public.dues_members(''{"state":"legacy"}'') r') -> 0 -> 'r' ->> 'total')::int, 4,
          'state legacy keeps the four people with old debts');
select is((select count(*)::int from jsonb_array_elements(tests.rows_as('u-treasurer', 'select public.dues_members(''{"state":"legacy"}'') r') -> 0 -> 'r' -> 'items') x
            where x -> 'legacyBalanceCents' = 'null'::jsonb), 0, 'each with an old-debts figure');
select * from finish();
rollback;
