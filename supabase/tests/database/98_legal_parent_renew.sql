-- M2i.2: parent_consent_renew. A linked parent renews for a child under 14 and the child's status clears; an unlinked parent, a parent of
-- a 14-year-old, a non-parent and a second call are refused; a replay by request id writes once.
begin;
select plan(16);
select tests.set_now('2027-03-01T09:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
-- u-parent is linked to u-member (made a child of 10); u-par1 is linked to u-s03 (16 in the fixtures)
update public.member_private set birth_date = '2016-05-05' where user_id = tests.uid('u-member');
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;

select ok(tests.throws_code('anon', format('select public.parent_consent_renew(%L)', tests.uid('u-member')), '42501'), 'anon is refused');
select ok(tests.throws_code('u-s05', format('select public.parent_consent_renew(%L)', tests.uid('u-member')), 'PT403', 'dbCore.errors.forbidden'), 'a non-parent is refused');
select ok(tests.throws_code('u-par1', format('select public.parent_consent_renew(%L)', tests.uid('u-member')), 'PT404', 'dbCore.errors.notFound'), 'an unlinked parent is refused');
select ok(tests.throws_code('u-par1', format('select public.parent_consent_renew(%L)', tests.uid('u-s03')), 'PT409', 'peopleDb.errors.childGivesOwnConsent'), 'the parent of a 14-year-old or older is refused');
select is((select count(*)::int from public.audit_log where seq > (select seq from audit_mark)), 0, 'refusals write no audit row');

-- before: the child is stale and needs a parent
select is(pg_temp.call('u-member', 'public.consent_status()') -> 'needsParent', 'true'::jsonb, 'the child is stale and needs a parent');
create temp table r1 as select pg_temp.call('u-parent', format('public.parent_consent_renew(%L, ''98000000-0000-4000-8000-000000000002'', true)', tests.uid('u-member'))) as r;
select is((select r ->> 'childId' from r1), tests.uid('u-member')::text, 'the renewal names the child');
select is(pg_temp.call('u-member', 'public.consent_status()') -> 'stale', '[]'::jsonb, 'the child''s status is clear');
select is(pg_temp.call('u-member', 'public.consent_status()') -> 'needsParent', 'false'::jsonb, 'and needs no parent any more');
select is((select count(distinct batch_id)::int || '/' || count(*)::int || '/' || count(distinct given_by_user_id)::int from public.member_consents
            where user_id = tests.uid('u-member') and version = '2027-01'), '1/3/1', 'privacy, terms and the photo choice: one batch, one giver');
select is((select given_by_user_id from public.member_consents where user_id = tests.uid('u-member') and version = '2027-01' limit 1), tests.uid('u-parent'), 'given by the parent');
select is((select count(*)::int from public.audit_log where seq > (select seq from audit_mark) and action = 'member.consents_reaccepted' and subject_user_id = tests.uid('u-member')), 1, 'one audit row on the child');

-- a replay writes once; a second call with a new request id has nothing to renew
select pg_temp.call('u-parent', format('public.parent_consent_renew(%L, ''98000000-0000-4000-8000-000000000002'', true)', tests.uid('u-member')));
select is((select count(*)::int from public.member_consents where user_id = tests.uid('u-member') and version = '2027-01'), 3, 'a replay by request id writes nothing');
select ok(tests.throws_code('u-parent', format('select public.parent_consent_renew(%L)', tests.uid('u-member')), 'PT409', 'legalDb.errors.nothingToRenew'), 'a second call has nothing to renew');

-- the photo choice is optional: a later photo bump alone is not a renewal, a terms bump is
update public.consent_documents set is_current = false where kind = 'terms' and is_current;
insert into public.consent_documents (kind, version, is_current) values ('terms', '2027-06', true);
select tests.set_now('2027-03-02T09:00:00Z');
select pg_temp.call('u-parent', format('public.parent_consent_renew(%L)', tests.uid('u-member')));
select is((select count(*)::int from public.member_consents where user_id = tests.uid('u-member') and version = '2027-06'), 1, 'only the changed kind is renewed, the photo untouched without a choice');
select is(pg_temp.call('u-member', 'public.consent_status()') -> 'stale', '[]'::jsonb, 'the child is clear again');

select * from finish();
rollback;
