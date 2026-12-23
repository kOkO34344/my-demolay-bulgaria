-- M2i.2: the current legal versions. One current row per kind, the launch rows exist, the unique current index holds after a second bump,
-- the documents stay readable by anyone and writable by nobody from outside.
begin;
select plan(11);

select is((select count(*)::int from public.consent_documents where is_current), 3, 'exactly three current rows');
select is((select array_agg(kind order by kind) from public.consent_documents where is_current), array['photo', 'privacy', 'terms'], 'one current row per kind');
select is((select count(*)::int from public.consent_documents where is_current and version = '2027-01' and published_at = '2027-01-01T00:00:00Z'), 3, 'the launch rows are current');
select is((select count(*)::int from public.consent_documents where kind = 'privacy' and version = '2026-09' and not is_current), 1, 'the earlier version stays as history, no longer current');
select is(jsonb_array_length(tests.rows_as('anon', 'select kind from public.consent_documents where is_current')), 3, 'anon reads the three current versions');
select is(jsonb_array_length(tests.rows_as('u-member', 'select kind from public.consent_documents where is_current')), 3, 'a member reads them too');
select ok(tests.throws_code('u-member', $$ insert into public.consent_documents (kind, version, is_current) values ('terms', '2099-01', false) $$, '42501'), 'a member cannot write a document row');
select ok(tests.throws_code('anon', $$ update public.consent_documents set is_current = false $$, '42501'), 'anon cannot change one');

-- a second bump: the old row stops being current first, then the new one is inserted
update public.consent_documents set is_current = false where kind = 'terms' and is_current;
insert into public.consent_documents (kind, version, is_current) values ('terms', '2027-06', true);
select is((select count(*)::int from public.consent_documents where kind = 'terms' and is_current), 1, 'still one current terms row after a second bump');
select is((select version from public.consent_documents where kind = 'terms' and is_current), '2027-06', 'and it is the new one');
select throws_ok($$ insert into public.consent_documents (kind, version, is_current) values ('terms', '2027-07', true) $$, '23505', null, 'a second current row of a kind is refused by the unique index');

select * from finish();
rollback;
