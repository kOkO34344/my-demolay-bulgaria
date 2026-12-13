-- RSVPs: capacity, deadlines, state rules, who may reply, the trigger guard and the locked-account hook.
begin;
select plan(40);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.ev(n int) returns text language sql as $$ select 'e2000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function pg_temp.rsvp(p text, n int, st text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.rsvp_set(%L, %L) as r', pg_temp.ev(n), st)) -> 0 -> 'r'
$$;
create function pg_temp.fails(p text, n int, st text, code text, key text default null) returns boolean language sql as $$
  select tests.throws_code(p, format('select public.rsvp_set(%L, %L)', pg_temp.ev(n), st), code, key)
$$;
create function pg_temp.going(n int) returns int language sql as $$
  select count(*)::int from public.rsvps where event_id = pg_temp.ev(n)::uuid and status = 'going'
$$;

-- second line of defence: the trigger refuses a ninth going reply on the capacity-8 event, even for the owner
select throws_ok(format($$ insert into public.rsvps (event_id, user_id, status) values (%L, tests.uid('u-s05'), 'going') $$, pg_temp.ev(4)),
  'PT409', 'messages.errors.eventFull', 'the trigger refuses a ninth going reply');
select throws_ok(format($$ update public.rsvps set status = 'going' where event_id = %L and user_id = tests.uid('u-s09') $$, pg_temp.ev(4)),
  'PT409', 'messages.errors.eventFull', 'the trigger refuses a maybe turning into a ninth going reply');
select lives_ok(format($$ update public.rsvps set responded_at = internal.now() where event_id = %L and user_id = tests.uid('u-s01') $$, pg_temp.ev(4)),
  'a going member can be touched on the full event');

-- going on the installation
select is(pg_temp.rsvp('u-member', 2, 'going') -> 'totals' ->> 'going', '13', 'going on the installation raises the total to 13');
select is(pg_temp.rsvp('u-member', 2, 'going') -> 'status', '"going"'::jsonb, 'the result carries the status');
select is(tests.keys(pg_temp.rsvp('u-member', 2, 'going')), array['status', 'totals'], 'rsvp_set returns exactly status and totals');
select is(pg_temp.going(2), 13, 'repeating going does not add a second row');

-- the full bowling event
select ok(pg_temp.fails('u-member', 4, 'going', 'PT409', 'messages.errors.eventFull'), 'going on the full event is refused');
select is(pg_temp.rsvp('u-member', 4, 'maybe') ->> 'status', 'maybe', 'maybe is allowed on the full event');
select is(pg_temp.rsvp('u-member', 4, 'not_going') ->> 'status', 'not_going', 'not_going is allowed on the full event');
select is(pg_temp.rsvp('u-s01', 4, 'going') -> 'totals' ->> 'going', '8', 'a going member re-confirming on the full event is fine');
select is(pg_temp.rsvp('u-s01', 4, 'maybe') -> 'totals' ->> 'going', '7', 'going to maybe frees a seat');
select is(pg_temp.rsvp('u-member', 4, 'going') -> 'totals' ->> 'isFull', 'true', 'another member takes the freed seat');
select ok(pg_temp.fails('u-s01', 4, 'going', 'PT409', 'messages.errors.eventFull'), 'the member who gave the seat up cannot take it back');
select is(pg_temp.going(4), 8, 'the going count never exceeds the capacity');

-- time and state rules
select ok(pg_temp.fails('u-member', 5, 'going', 'PT409', 'messages.errors.registrationClosed'), 'after the registration deadline');
select ok(pg_temp.fails('u-member', 5, 'maybe', 'PT409', 'messages.errors.registrationClosed'), 'a maybe reply is closed too');
select ok(pg_temp.fails('u-s12', 7, 'going', 'PT409', 'messages.errors.eventNotPublished'), 'a draft takes no replies');
select ok(pg_temp.fails('u-member', 7, 'going', 'PT404'), 'a draft is invisible to a member');
select ok(pg_temp.fails('u-member', 6, 'going', 'PT409', 'messages.errors.eventCancelled'), 'a cancelled event takes no replies');
select ok(pg_temp.fails('u-member', 2, 'yes', 'PT422'), 'an unknown status is refused');
select tests.set_now('2026-06-07T00:00:00Z');
select ok(pg_temp.fails('u-member', 1, 'maybe', 'PT409', 'messages.errors.eventPast'), 'a started event takes no replies');
select tests.set_now('2026-06-01T09:00:00Z');

-- who may reply
select ok(pg_temp.fails('u-par1', 2, 'going', 'PT403'), 'a linked parent cannot reply');
select ok(pg_temp.fails('x-parent-unlinked', 2, 'going', 'PT403'), 'an unlinked parent cannot reply');
select ok(pg_temp.fails('u-s10', 2, 'going', 'PT403', 'dbCore.errors.forbidden'), 'a suspended member is refused');
select ok(pg_temp.fails('x-expelled', 2, 'going', 'PT403', 'dbCore.errors.forbidden'), 'an expelled member is refused');
select ok(pg_temp.fails('x-locked-suspended', 2, 'going', 'PT403', 'dbCore.errors.forbidden'), 'a locked account holding a role is refused');
select ok(pg_temp.fails('u-s11', 2, 'going', 'PT403', 'dbCore.errors.forbidden'), 'a pending member is refused');
select ok(pg_temp.fails('u-p01', 2, 'going', 'PT404'), 'another chapter cannot see the event');
select ok(tests.throws_code('anon', format('select public.rsvp_set(%L, ''going'')', pg_temp.ev(2)), '42501'), 'anon is denied');
select is(pg_temp.rsvp('x-senior', 2, 'maybe') ->> 'status', 'maybe', 'a senior replies');
select is(pg_temp.rsvp('u-national-officer', 11, 'maybe') ->> 'status', 'maybe', 'a national role replies to a national event');
select is(pg_temp.rsvp('u-member', 11, 'going') -> 'totals' ->> 'going', '7', 'a ch-1 member replies to the national conference');

-- no uid parameter
select is((select proargnames from pg_proc where proname = 'rsvp_set' and pronamespace = 'public'::regnamespace), array['p_event_id', 'p_status'], 'rsvp_set takes no caller uid');
select is(has_function_privilege('anon', 'public.rsvp_set(uuid, text)', 'execute'), false, 'anon cannot execute rsvp_set');

-- locked-account cleanup: suspending or expelling frees the seats of future events only
select ok(exists (select 1 from internal.member_lock_hooks where fn = 'internal.release_user_rsvps(uuid)'::regprocedure::regproc), 'the hook is registered');
select is((select count(*)::int from public.rsvps where user_id = tests.uid('u-s06')), 7, 'u-s06 holds five future replies and two past replies');
select tests.as_user('u-admin');
select public.set_member_status(tests.uid('u-s06'), 'suspended', 'Hook test: suspension');
select tests.reset();
select is((select array_agg(event_id::text order by event_id) from public.rsvps where user_id = tests.uid('u-s06')), array[pg_temp.ev(8), pg_temp.ev(9)], 'suspension freed the future seats and kept the past replies');
select is(pg_temp.going(4), 7, 'the bowling seat is free again');
select tests.as_user('u-admin');
select public.set_member_status(tests.uid('u-s07'), 'expelled', 'Hook test: expulsion');
select tests.reset();
select is((select count(*)::int from public.rsvps r join public.events e on e.id = r.event_id where r.user_id = tests.uid('u-s07') and e.starts_at > internal.now()), 0, 'expulsion freed every future reply');

select * from finish();
rollback;
