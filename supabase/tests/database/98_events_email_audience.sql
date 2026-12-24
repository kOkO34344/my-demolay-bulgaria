-- M2i.7: who hears about a new event, in the app and by e-mail. A chapter event (published by an officer, or added by a member) reaches
-- the chapter's members, seniors and advisors, the parents of its members and every sysadmin; a national event reaches everyone.
-- The actor is never told, a person who switched events e-mail off keeps the in-app notice and gets no mail, nobody gets two.
begin;
select plan(44);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.inp(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', 'Audience test event', 'summary', 'A summary.', 'description', 'A description.'),
      'bg', jsonb_build_object('title', 'Тест на аудиторията', 'summary', 'Резюме.', 'description', 'Описание.')),
    'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'meeting',
    'startsAt', '2026-07-01T15:00:00.000Z', 'endsAt', '2026-07-01T17:00:00.000Z',
    'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
    'capacity', null, 'registrationDeadline', null, 'participantVisibility', 'organizers') || over
$$;
-- the people with an in-app notice of this kind about this event, and the people with a queued e-mail about it
create function pg_temp.told(p_event text, p_key text) returns uuid[] language sql as $$
  select coalesce(array_agg(n.user_id order by n.user_id), '{}') from public.notifications n
   where n.title ->> 'key' = p_key || '.title' and n.link ->> 'entityId' = p_event
$$;
create function pg_temp.mailed(p_event text, p_key text) returns uuid[] language sql as $$
  select coalesce(array_agg(o.user_id order by o.user_id), '{}') from public.email_outbox o
   where o.key = p_key and o.params ->> 'eventId' = p_event
$$;
create function pg_temp.uids(variadic p text[]) returns uuid[] language sql as $$
  select coalesce(array_agg(tests.uid(x) order by tests.uid(x)), '{}') from unnest(p) x
$$;
create function pg_temp.has(p uuid[], who text) returns boolean language sql as $$ select tests.uid(who) = any (p) $$;

-- a second guardian link: Maria (home chapter ch-1) is the parent of a ch-2 member; her own chapter must not matter
insert into public.parent_child_links (parent_id, child_id, source)
values ('35cb0a68-4601-03ad-8c0e-733ddad7b6e1', tests.uid('u-p01'), 'fixture');

-- ---- a chapter event published by the chairman ---------------------------------------------------
create temp table ev_a as
  select tests.rows_as('u-s12', format('select public.create_event(%L::jsonb, true) as e', pg_temp.inp())) -> 0 -> 'e' ->> 'id' as id;
create temp table told_a as select pg_temp.told((select id from ev_a), 'messages.notifications.eventPublished') as u;
create temp table mail_a as select pg_temp.mailed((select id from ev_a), 'messages.notifications.eventPublished') as u;

select ok(pg_temp.has((select u from told_a), 'u-s05') and pg_temp.has((select u from told_a), 'u-member'), 'members of the chapter are told');
select ok(pg_temp.has((select u from told_a), 'u-advisor'), 'an advisor of the chapter is told');
select ok(pg_temp.has((select u from told_a), 'x-senior') = (select exists (select 1 from public.members m where m.user_id = tests.uid('x-senior') and m.chapter_id = 'c0a00000-0000-4000-8000-000000000001')),
  'a senior is told when the chapter is their home');
select ok(pg_temp.has((select u from told_a), 'u-parent'), 'the parent of a chapter member is told');
select ok(pg_temp.has((select u from told_a), 'u-admin'), 'the sysadmin is told, although their home chapter is another');
select ok(not pg_temp.has((select u from told_a), 'u-p01'), 'a member of another chapter is not told');
select ok(not exists (select 1 from public.members m where m.user_id in (select unnest(u) from told_a) and m.chapter_id <> 'c0a00000-0000-4000-8000-000000000001'
                         and m.member_type <> 'parent' and not exists (select 1 from public.role_assignments ra where ra.user_id = m.user_id and ra.ended_at is null and ra.role = 'sysadmin')
                         and not exists (select 1 from public.role_assignments ra where ra.user_id = m.user_id and ra.ended_at is null and 'c0a00000-0000-4000-8000-000000000001' = any (ra.chapter_ids))),
  'every other person told belongs to the chapter by home or by an office');
select ok(not pg_temp.has((select u from told_a), 'u-s12'), 'the actor is not told');
select ok(not pg_temp.has((select u from told_a), 'u-s10') and not pg_temp.has((select u from told_a), 'u-s11'), 'a suspended or pending member is not told');
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-parent') and link ->> 'entityId' = (select id from ev_a)), 1, 'a person is told once');
-- Maria: her child is in ch-2, so a ch-1 event does not reach her
select ok(not exists (select 1 from unnest((select u from told_a)) x where x = '35cb0a68-4601-03ad-8c0e-733ddad7b6e1'), 'the parent of a member of another chapter is not told');
select ok(exists (select 1 from unnest((select u from told_a)) x where x = 'ecf88c27-7522-d88f-8dc0-64db7d25de68'), 'the other parent of a ch-1 member is told');

-- e-mail: the same people, once each
select is((select u from mail_a), (select u from told_a), 'everybody told in the app is also queued for e-mail');
select is((select count(*)::int from public.email_outbox where params ->> 'eventId' = (select id from ev_a)), (select count(distinct user_id)::int from public.email_outbox where params ->> 'eventId' = (select id from ev_a)), 'no person has two mails');
select is((select count(*)::int from public.email_outbox where params ->> 'eventId' = (select id from ev_a) and state = 'pending'), cardinality((select u from mail_a)), 'the mails are queued as pending (a person who chose a digest gets it in the digest)');

-- ---- opt-out ---------------------------------------------------------------------------------------------
select tests.set_prefs('u-s05', '{"categories":{"events":{"inApp":true,"email":false}}}');
select tests.set_prefs('u-parent', '{"categories":{"events":{"inApp":true,"email":false}}}');
create temp table ev_b as
  select tests.rows_as('u-s12', format('select public.create_event(%L::jsonb, true) as e', pg_temp.inp('{"category":"social"}'))) -> 0 -> 'e' ->> 'id' as id;
select ok(pg_temp.has(pg_temp.told((select id from ev_b), 'messages.notifications.eventPublished'), 'u-s05'), 'a member with events e-mail off still gets the notice in the app');
select ok(not pg_temp.has(pg_temp.mailed((select id from ev_b), 'messages.notifications.eventPublished'), 'u-s05'), 'and no e-mail');
select ok(not pg_temp.has(pg_temp.mailed((select id from ev_b), 'messages.notifications.eventPublished'), 'u-parent') and pg_temp.has(pg_temp.told((select id from ev_b), 'messages.notifications.eventPublished'), 'u-parent'),
  'the same holds for a parent');
select ok(pg_temp.has(pg_temp.mailed((select id from ev_b), 'messages.notifications.eventPublished'), 'u-member'), 'the others are mailed');
select tests.set_prefs('u-s05', '{"categories":{"events":{"inApp":true,"email":true}}}');
select tests.set_prefs('u-parent', '{"categories":{"events":{"inApp":true,"email":true}}}');

-- the e-mail carries the event id (the link of the mail), and the subject needs nothing else
select is((select count(*)::int from public.email_outbox where params ->> 'eventId' = (select id from ev_a) and params ? 'title'), cardinality((select u from mail_a)), 'a published-event mail carries the title for the subject');

-- ---- a national event ---------------------------------------------------------------------------------------
create temp table ev_n as
  select tests.rows_as('u-admin', format('select public.create_event(%L::jsonb, true) as e', pg_temp.inp('{"scope":"national","chapterId":null}'))) -> 0 -> 'e' ->> 'id' as id;
create temp table told_n as select pg_temp.told((select id from ev_n), 'messages.notifications.eventPublished') as u;
select is((select e.scope from public.events e where e.id = (select id from ev_n)::uuid), 'national', 'the national event exists');
select ok(pg_temp.has((select u from told_n), 'u-p01') and pg_temp.has((select u from told_n), 'u-s05'), 'members of every chapter are told of a national event');
select ok(pg_temp.has((select u from told_n), 'u-parent'), 'parents are told of a national event');
select ok(exists (select 1 from unnest((select u from told_n)) x where x = '35cb0a68-4601-03ad-8c0e-733ddad7b6e1'), 'a parent without a ch-1 child is told of a national event too');
select ok(pg_temp.has((select u from told_n), 'u-advisor'), 'advisors are told of a national event');
select ok(not pg_temp.has((select u from told_n), 'u-admin'), 'the actor, here the sysadmin, is not told');
select ok(not pg_temp.has((select u from told_n), 'u-s10') and not pg_temp.has((select u from told_n), 'u-s11'), 'suspended and pending members are not told of a national event');
select is((select u from told_n),
  (select coalesce(array_agg(m.user_id order by m.user_id), '{}') from public.members m where m.status = 'active' and m.user_id <> tests.uid('u-admin')),
  'a national event reaches every active person but the actor');
select is(pg_temp.mailed((select id from ev_n), 'messages.notifications.eventPublished'), (select u from told_n), 'and every one of them gets the mail');


-- ---- an event added by a member -----------------------------------------------------------------------------------------
create function pg_temp.add(p text, over jsonb default '{}') returns text language sql as $$
  select tests.rows_as(p, format('select public.add_event(%L::jsonb) as e', pg_temp.inp(jsonb_build_object(
    'translations', jsonb_build_object('bg', jsonb_build_object('title', 'Добавено от член', 'summary', '', 'description', ''))) || over))) -> 0 -> 'e' ->> 'id'
$$;
create temp table ev_m as select pg_temp.add('u-s05') as id;
create temp table told_m as
  select pg_temp.told((select id from ev_m), 'messages.notifications.eventAdded')
         || pg_temp.told((select id from ev_m), 'messages.notifications.eventAddedParent')
         || pg_temp.told((select id from ev_m), 'messages.notifications.eventAddedAdmin') as u;
select ok(pg_temp.has(pg_temp.told((select id from ev_m), 'messages.notifications.eventAdded'), 'u-member')
          and pg_temp.has(pg_temp.told((select id from ev_m), 'messages.notifications.eventAdded'), 'u-advisor'), 'members and advisors of the chapter are told of a member-added event');
select ok(pg_temp.has(pg_temp.told((select id from ev_m), 'messages.notifications.eventAdded'), 'u-s01'), 'the officers are still told');
select ok(pg_temp.has(pg_temp.told((select id from ev_m), 'messages.notifications.eventAddedParent'), 'u-parent'), 'the parent of a member is told, in the wording for parents');
select ok(pg_temp.has(pg_temp.told((select id from ev_m), 'messages.notifications.eventAddedAdmin'), 'u-admin'), 'the sysadmin is told, in the neutral wording');
select ok(not pg_temp.has((select u from told_m), 'u-s05'), 'the member who added it is not told');
select ok(not pg_temp.has((select u from told_m), 'u-p01'), 'a member of another chapter is not told');
select ok(not exists (select 1 from unnest((select u from told_m)) x where x = '35cb0a68-4601-03ad-8c0e-733ddad7b6e1'), 'the parent of a member of another chapter is not told');
select is(cardinality((select u from told_m)), (select count(distinct x)::int from unnest((select u from told_m)) x), 'nobody is told twice');
select is(cardinality(pg_temp.mailed((select id from ev_m), 'messages.notifications.eventAdded') || pg_temp.mailed((select id from ev_m), 'messages.notifications.eventAddedParent')
                       || pg_temp.mailed((select id from ev_m), 'messages.notifications.eventAddedAdmin')), cardinality((select u from told_m)), 'every one of them is mailed, once');
select is((select tests.keys(title -> 'params') from public.notifications where user_id = tests.uid('u-member') and link ->> 'entityId' = (select id from ev_m) limit 1), array['chapterId', 'eventId'], 'the notice carries ids only, never the creator or the title');
select is((select count(*)::int from public.notifications where link ->> 'entityId' = (select id from ev_m) and actor_id is not null), 0, 'no notice names an actor');
select is((select count(*)::int from public.email_outbox o where o.params ->> 'eventId' = (select id from ev_m) and (o.params ? 'title' or o.params ? 'creator' or o.params ? 'createdBy')), 0, 'no mail row carries a title or the creator');
select tests.set_prefs('u-member', '{"categories":{"events":{"inApp":true,"email":false}}}');
create temp table ev_m2 as select pg_temp.add('u-s06') as id;
select ok(pg_temp.has(pg_temp.told((select id from ev_m2), 'messages.notifications.eventAdded'), 'u-member') and not pg_temp.has(pg_temp.mailed((select id from ev_m2), 'messages.notifications.eventAdded'), 'u-member'), 'a member-added event respects the person''s e-mail opt-out');
-- a sysadmin who belongs to the chapter gets one notice, in the members' wording
update public.members set chapter_id = 'c0a00000-0000-4000-8000-000000000001' where user_id = tests.uid('u-admin');
create temp table ev_m3 as select pg_temp.add('u-s05') as id;
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-admin') and link ->> 'entityId' = (select id from ev_m3)), 1, 'a sysadmin of the chapter is told once');
select ok(pg_temp.has(pg_temp.told((select id from ev_m3), 'messages.notifications.eventAdded'), 'u-admin'), 'in the members'' wording');

select finish();
rollback;
