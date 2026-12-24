-- M2i.2: consent_status. Stale required kinds, photoChanged, needsParent for a person under 14, no birth date in the result.
begin;
select plan(18);
select tests.set_now('2027-03-01T09:00:00Z');

create function pg_temp.st(p text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select public.consent_status() as r') -> 0 -> 'r'
$$;
create function pg_temp.accept_rows(p_uid uuid, p_kinds text[], p_ver text) returns void language sql as $$
  insert into public.member_consents (user_id, kind, version, granted, accepted_at)
  select p_uid, k, p_ver, true, '2027-01-02T00:00:00Z' from unnest(p_kinds) k
$$;

select ok(tests.throws_code('anon', 'select public.consent_status()', '42501'), 'anon is refused');

-- (set up first, before any write of the test: the fixture member u-s06 has no consent rows at all)
alter table public.member_consents disable trigger member_consents_append_only;
delete from public.member_consents where user_id = tests.uid('u-s06');
alter table public.member_consents enable trigger member_consents_append_only;

-- the fixtures accepted 2026-09: both required kinds are stale
select is(pg_temp.st('u-s05') -> 'stale', '["privacy", "terms"]'::jsonb, 'an account on the earlier version is stale for both required kinds');
select is(pg_temp.st('u-s05') -> 'current', '{"privacy": "2027-01", "terms": "2027-01", "photo": "2027-01"}'::jsonb, 'the current versions are returned');
select is(pg_temp.st('u-s05') -> 'accepted', '{"privacy": "2026-09", "terms": "2026-09", "photo": "2026-09"}'::jsonb, 'the accepted versions are the latest granted rows');
select is(tests.keys(pg_temp.st('u-s05')), array['accepted', 'current', 'needsParent', 'photoChanged', 'stale'], 'the exact keys');
select is(pg_temp.st('u-s05') -> 'photoChanged', 'true'::jsonb, 'a granted photo row of an older version sets photoChanged');
select is(pg_temp.st('u-s05') -> 'needsParent', 'false'::jsonb, 'an adult never needs a parent');

-- a fresh account with the current rows
select pg_temp.accept_rows(tests.uid('u-s05'), array['privacy', 'terms', 'photo'], '2027-01');
select is(pg_temp.st('u-s05') -> 'stale', '[]'::jsonb, 'with the current rows nothing is stale');
select is(pg_temp.st('u-s05') -> 'photoChanged', 'false'::jsonb, 'and the photo did not change');

-- a bump of terms
update public.consent_documents set is_current = false where kind = 'terms' and is_current;
insert into public.consent_documents (kind, version, is_current) values ('terms', '2027-06', true);
select is(pg_temp.st('u-s05') -> 'stale', '["terms"]'::jsonb, 'after a bump of terms it is stale and privacy is not');

-- a bump of photo: asks, never blocks
update public.consent_documents set is_current = false where kind = 'photo' and is_current;
insert into public.consent_documents (kind, version, is_current) values ('photo', '2027-06', true);
select is(pg_temp.st('u-s05') -> 'stale', '["terms"]'::jsonb, 'a photo bump leaves stale unchanged');
select is(pg_temp.st('u-s05') -> 'photoChanged', 'true'::jsonb, 'and sets photoChanged');
select is(pg_temp.st('u-s05') -> 'current' ->> 'photo', '2027-06', 'the new photo version is current');
-- a withdrawn photo does not ask again
insert into public.member_consents (user_id, kind, version, granted, accepted_at) values (tests.uid('u-s05'), 'photo', '2027-01', false, '2027-02-01T00:00:00Z');
select is(pg_temp.st('u-s05') -> 'photoChanged', 'false'::jsonb, 'a person who withdrew the photo consent is not asked again');

-- an account with no rows at all is stale for both and has no accepted version
select is(pg_temp.st('u-s06') -> 'stale', '["privacy", "terms"]'::jsonb, 'an account with no rows is stale for both');
select is(pg_temp.st('u-s06') -> 'accepted', '{"privacy": null, "terms": null, "photo": null}'::jsonb, 'with nothing accepted');

-- a person under 14 (the fixture member moved to a child's birth date): needsParent, and no birth date anywhere
update public.member_private set birth_date = '2016-05-05' where user_id = tests.uid('u-member');
select is(pg_temp.st('u-member') -> 'needsParent', 'true'::jsonb, 'a person under 14 with stale kinds needs a parent');
select is(pg_temp.st('u-member')::text ~ '(2016|-05-)', false, 'no birth date in the result');
select * from finish();
rollback;
