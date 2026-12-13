-- Events fixtures (fictional). 18 events mirroring apps/member/src/data/mock/seed/events.ts, with times
-- relative to the fixed clock 2026-06-01 (Europe/Sofia wall time), plus the audited-RPC registry rows,
-- the lint allowlist rows and the concurrency setup function. Personas come from 20_fixtures_core only.
-- Events, notes and attendance are guarded by internal.require_audit; the seed gate exempts this file.
-- SET LOCAL: the gate must still be on when the deferred audit guard runs at commit; both revert on commit.
set local dm.seeding = 'on';
set local dm.test_now = '2026-06-01T09:00:00Z';

-- Sofia wall-clock time `d` days after the fixed clock date.
create function pg_temp.sofia(d int, t text) returns timestamptz language sql as $$
  select ((date '2026-06-01' + d) + t::time) at time zone 'Europe/Sofia'
$$;
-- Deterministic uuid of event number n.
create function pg_temp.ev(n int) returns uuid language sql as $$
  select ('e2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.chap(n int) returns uuid language sql as $$
  select ('c0a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

-- n, status, chapter (null = national), category, start (day, time), end (day, time), organizer, capacity,
-- deadline (day, time) or null, visibility, titles, summaries, venue, online url, cancel reason
create temp table ev_seed as
select * from (values
  (1,  'published', 1,    'meeting',    5,  '11:00', 5,  '13:00', 'u-officer',          null::int, null::int, null::text, 'members',
   'Working meeting: public speaking', 'Работна среща: говорене пред публика',
   'Regular working meeting: chapter business, officer reports and a practical session on public speaking.',
   'Редовна работна среща: текущи въпроси, отчети на длъжностните лица и практическа сесия за говорене пред публика.', null::text, null::text),
  (2,  'published', 1,    'ceremony',   12, '17:00', 12, '20:00', 'u-officer',          60, 10, '23:59', 'members',
   'Installation of officers', 'Инсталиране на длъжностните лица',
   'Public installation ceremony for the new officers, followed by a reception. Families and friends are welcome.',
   'Открита церемония по инсталиране на новите длъжностни лица, последвана от коктейл. Семействата и приятелите са добре дошли.', null, null),
  (3,  'published', 1,    'service',    19, '14:00', 19, '17:00', 'u-officer',          12, 16, '20:00', 'organizers',
   'Day of Comfort: care home visit', 'Ден на утехата: посещение в дом за възрастни',
   'A service visit to a care home. The participant list is visible to organizers only.',
   'Посещение с благотворителна цел в дом за възрастни хора. Списъкът с участници се вижда само от организаторите.', null, null),
  (4,  'published', 1,    'social',     8,  '18:30', 8,  '21:00', 'u-officer',          8, 7, '18:00', 'members',
   'Bowling evening', 'Боулинг вечер',
   'An evening of bowling for the chapter. Eight places only, so reply early.',
   'Вечер на боулинг за обителта. Само осем места, затова отговорете навреме.', null, null),
  (5,  'published', 1,    'education',  3,  '10:00', 3,  '13:00', 'u-s01',              20, -1, '20:00', 'members',
   'Study session: ritual and history', 'Учебна сесия: ритуал и история',
   'A study session on the ritual and the history of the order. Registration has closed.',
   'Учебна сесия за ритуала и историята на ордена. Записването е приключило.', null, null),
  (6,  'cancelled', 1,    'social',     6,  '08:00', 6,  '16:00', 'u-officer',          25, 4, '20:00', 'members',
   'Spring hike', 'Пролетен поход',
   'A day hike in the mountains for the whole chapter.',
   'Еднодневен поход в планината за цялата обител.', null, 'Bad weather forecast (fictional demo reason).'),
  (7,  'draft',     1,    'fundraiser', 45, '10:00', 45, '18:00', 'u-officer',          null, null, null, 'members',
   'Charity bazaar', 'Благотворителен базар',
   'A charity bazaar to raise funds for the chapter service projects.',
   'Благотворителен базар за набиране на средства за обителните социални проекти.', null, null),
  (8,  'published', 1,    'meeting',    -9, '11:00', -9, '13:00', 'u-officer',          null, null, null, 'members',
   'Working meeting: yearly planning', 'Работна среща: годишно планиране',
   'Regular working meeting with the yearly plan. Attendance was recorded.',
   'Редовна работна среща с годишния план. Присъствието е записано.', null, null),
  (9,  'published', 1,    'service',    -16, '10:00', -16, '16:00', 'u-officer',        16, null, null, 'organizers',
   'Food drive', 'Събиране на храна',
   'A food drive for families in need, organized with local partners.',
   'Кампания за събиране на храна за семейства в нужда, организирана с местни партньори.', null, null),
  (10, 'published', 1,    'ceremony',   -30, '18:00', -30, '20:30', 'u-officer',        70, -32, '20:00', 'members',
   'Parents evening', 'Родителска вечер',
   'An evening with the parents of the members. Attendance has not been recorded yet.',
   'Вечер с родителите на членовете. Присъствието още не е записано.', null, null),
  (11, 'published', null, 'conference', 33, '09:00', 34, '17:00', 'u-national-officer', 120, 25, '23:59', 'members',
   'National conference', 'Национална конференция',
   'The yearly national conference for members of every chapter.',
   'Годишната национална конференция за членове на всички обители.', null, null),
  (12, 'published', null, 'education',  15, '19:00', 15, '20:30', 'u-national-officer', 40, 14, '12:00', 'organizers',
   'Online workshop: public speaking', 'Онлайн уъркшоп: говорене пред публика',
   'An online workshop for members of every chapter. The meeting link is shared with registered participants.',
   'Онлайн уъркшоп за членове на всички обители. Връзката за срещата се споделя със записаните участници.', 'https://meet.example.org/demolay-public-speaking', null),
  (13, 'published', null, 'education',  -20, '19:00', -20, '20:00', 'u-national-officer', 50, null, null, 'organizers',
   'Portal briefing', 'Запознаване с портала',
   'An online briefing about the member portal.',
   'Онлайн запознаване с членския портал.', null, null),
  (14, 'published', 2,    'sports',     22, '10:00', 22, '15:00', 'u-p03',              48, 18, '20:00', 'members',
   'Football tournament', 'Футболен турнир',
   'A friendly football tournament organized by the Plovdiv chapter.',
   'Приятелски футболен турнир, организиран от пловдивската обител.', null, null),
  (15, 'published', 2,    'ceremony',   -36, '10:00', -36, '11:30', 'u-p03',            null, null, null, 'members',
   'Wreath laying', 'Полагане на венец',
   'A wreath laying ceremony by the Plovdiv chapter.',
   'Церемония по полагане на венец от пловдивската обител.', null, null),
  (16, 'published', 3,    'meeting',    9,  '16:00', 9,  '18:00', 'u-admin',            null, null, null, 'members',
   'Chapter meeting', 'Среща на обителта',
   'A regular meeting of the Varna chapter.',
   'Редовна среща на варненската обител.', null, null),
  (17, 'published', 4,    'service',    11, '09:00', 11, '12:00', 'u-national-officer', 30, null, null, 'members',
   'Neighbourhood clean-up', 'Почистване на квартала',
   'A neighbourhood clean-up organized by the Burgas chapter.',
   'Почистване на квартала, организирано от бургаската обител.', null, null),
  (18, 'published', 5,    'education',  16, '10:30', 16, '12:30', 'u-national-officer', 25, 14, '18:00', 'members',
   'History walk', 'Историческа разходка',
   'A guided history walk through the old town of Veliko Tarnovo.',
   'Водена историческа разходка из стария град на Велико Търново.', null, null)
) as t(n, status, chapter_n, category, sd, st, ed, et, organizer, capacity, dd, dt, visibility,
       title_en, title_bg, summary_en, summary_bg, url, cancel_reason);

insert into public.events (id, status, scope, chapter_id, category, title_en, title_bg, summary_en, summary_bg,
  description_en, description_bg, translation_status_en, translation_status_bg, starts_at, ends_at, registration_deadline,
  location_name_en, location_name_bg, address_en, address_bg, online, location_url, organizer_id, created_by, capacity,
  participant_visibility, cancelled_reason, cancelled_at, published_at, created_at, updated_at)
select pg_temp.ev(s.n), s.status, case when s.chapter_n is null then 'national' else 'chapter' end, pg_temp.chap(s.chapter_n),
  s.category, s.title_en, s.title_bg, s.summary_en, s.summary_bg,
  s.summary_en || E'\n\nThis is a fictional event used for demonstration.',
  s.summary_bg || E'\n\nТова е измислено събитие за демонстрация.',
  'reviewed', 'reviewed',
  pg_temp.sofia(s.sd, s.st), pg_temp.sofia(s.ed, s.et),
  case when s.dd is null then null else pg_temp.sofia(s.dd, s.dt) end,
  case when s.url is not null then 'Online' else 'Chapter meeting hall (demo venue)' end,
  case when s.url is not null then 'Онлайн' else 'Зала на обителта (демо място)' end,
  case when s.url is not null then 'Link shared with registered participants' else 'Fictional address (demo)' end,
  case when s.url is not null then 'Връзката се изпраща на записаните участници' else 'Измислен адрес (демо)' end,
  s.url is not null, s.url, tests.uid(s.organizer), tests.uid(s.organizer), s.capacity, s.visibility,
  s.cancel_reason, case when s.cancel_reason is not null then pg_temp.sofia(-1, '12:00') end,
  case when s.status = 'draft' then null else least(pg_temp.sofia(s.sd, s.st) - interval '2 days', pg_temp.sofia(-2, '10:00')) end,
  case when s.status = 'draft' then pg_temp.sofia(-3, '18:00')
       else least(pg_temp.sofia(s.sd, s.st) - interval '2 days', pg_temp.sofia(-2, '10:00')) - interval '1 hour' end,
  pg_temp.sofia(-1, '09:00')
from ev_seed s;

-- Replies: n, persona, status. u-s10 (suspended) and x-expelled keep future replies on purpose: lists exclude
-- them and the lock hook frees seats when an active member is suspended.
insert into public.rsvps (event_id, user_id, status, responded_at)
select pg_temp.ev(r.n), tests.uid(r.p), r.st, pg_temp.sofia(-1, '10:00') + (row_number() over (order by r.n, r.p)) * interval '1 minute'
from (values
  (1, 'u-member', 'going'), (1, 'u-officer', 'going'), (1, 'u-advisor', 'going'), (1, 'u-s01', 'going'), (1, 'u-s02', 'going'),
  (1, 'u-s06', 'going'), (1, 'u-s07', 'going'), (1, 'u-s10', 'going'), (1, 'x-expelled', 'going'),
  (1, 'u-s03', 'maybe'), (1, 'u-s12', 'maybe'), (1, 'u-s08', 'not_going'),
  (2, 'u-officer', 'going'), (2, 'u-advisor', 'going'), (2, 'u-s01', 'going'), (2, 'u-s02', 'going'), (2, 'u-s03', 'going'),
  (2, 'u-s05', 'going'), (2, 'u-s06', 'going'), (2, 'u-s07', 'going'), (2, 'u-s08', 'going'), (2, 'u-s09', 'going'),
  (2, 'u-s12', 'going'), (2, 'x-adult-member', 'going'), (2, 'u-national-officer', 'maybe'), (2, 'u-admin', 'maybe'),
  (3, 'u-officer', 'going'), (3, 'u-advisor', 'going'), (3, 'u-s01', 'going'), (3, 'u-s02', 'going'), (3, 'u-s03', 'going'),
  (3, 'u-s06', 'going'), (3, 'u-s07', 'going'), (3, 'u-s08', 'going'), (3, 'u-s12', 'going'), (3, 'x-adult-member', 'going'),
  (3, 'u-s05', 'maybe'), (3, 'x-senior', 'not_going'),
  (4, 'u-officer', 'going'), (4, 'u-s01', 'going'), (4, 'u-s02', 'going'), (4, 'u-s03', 'going'), (4, 'u-s06', 'going'),
  (4, 'u-s07', 'going'), (4, 'u-s08', 'going'), (4, 'x-adult-member', 'going'), (4, 'u-s09', 'maybe'),
  (5, 'u-s01', 'going'), (5, 'u-s02', 'going'), (5, 'u-s03', 'going'), (5, 'u-s05', 'going'), (5, 'u-s08', 'going'), (5, 'u-s09', 'maybe'),
  (6, 'u-member', 'going'), (6, 'u-s01', 'going'), (6, 'u-s06', 'going'), (6, 'u-s07', 'maybe'),
  (8, 'u-officer', 'going'), (8, 'u-advisor', 'going'), (8, 'u-s01', 'going'), (8, 'u-s02', 'going'), (8, 'u-s06', 'going'),
  (8, 'u-member', 'going'), (8, 'x-adult-member', 'going'), (8, 'u-s03', 'not_going'), (8, 'u-s05', 'maybe'),
  (9, 'u-member', 'going'), (9, 'u-officer', 'going'), (9, 'u-s01', 'going'), (9, 'u-s05', 'going'), (9, 'u-s06', 'going'),
  (9, 'u-s08', 'going'), (9, 'u-s02', 'maybe'),
  (10, 'u-officer', 'going'), (10, 'u-advisor', 'going'), (10, 'u-s01', 'going'), (10, 'u-s02', 'going'), (10, 'u-s03', 'going'),
  (10, 'u-s05', 'going'), (10, 'u-member', 'going'), (10, 'x-adult-member', 'going'), (10, 'u-s12', 'going'),
  (11, 'u-national-officer', 'going'), (11, 'u-admin', 'going'), (11, 'u-s12', 'going'), (11, 'x-nat-officer', 'going'),
  (11, 'u-p01', 'going'), (11, 'u-p02', 'going'), (11, 'u-officer', 'going'), (11, 'u-member', 'maybe'), (11, 'u-s07', 'maybe'),
  (11, 'u-p03', 'not_going'),
  (12, 'u-s07', 'going'), (12, 'u-s01', 'going'), (12, 'u-p03', 'going'), (12, 'u-p01', 'going'), (12, 'u-officer', 'maybe'),
  (13, 'u-officer', 'going'), (13, 'u-advisor', 'going'), (13, 'u-s01', 'going'), (13, 'u-p01', 'going'),
  (13, 'u-national-officer', 'going'), (13, 'u-admin', 'going'), (13, 'x-nat-officer', 'going'),
  (14, 'u-p01', 'going'), (14, 'u-p02', 'going'), (14, 'u-p03', 'going'), (14, 'u-national-officer', 'going'), (14, 'x-ch2-chairman', 'maybe'),
  (15, 'u-p01', 'going'), (15, 'u-p02', 'going'), (15, 'u-p03', 'going'),
  (16, 'u-admin', 'going'),
  (17, 'u-national-officer', 'going'),
  (18, 'u-national-officer', 'going')
) as r(n, p, st);

-- Organizer notes (append-only).
insert into public.event_notes (id, event_id, author_id, body, created_at) values
  ('e2a00000-0000-4000-8000-000000000001', pg_temp.ev(1), tests.uid('u-officer'),
   'Hall key: collect it from the advisor the evening before.', pg_temp.sofia(-2, '19:30')),
  ('e2a00000-0000-4000-8000-000000000002', pg_temp.ev(2), tests.uid('u-advisor'),
   'Certificates are ordered; collect them from the print shop two days before the ceremony.', pg_temp.sofia(-3, '21:00'));

-- Attendance of the past working meeting (the parents evening and the food drive have none).
insert into public.attendance (event_id, user_id, status, recorded_by, recorded_at) values
  (pg_temp.ev(8), tests.uid('u-officer'), 'present', tests.uid('u-officer'), pg_temp.sofia(-8, '12:00')),
  (pg_temp.ev(8), tests.uid('u-advisor'), 'present', tests.uid('u-officer'), pg_temp.sofia(-8, '12:00')),
  (pg_temp.ev(8), tests.uid('u-s01'), 'present', tests.uid('u-officer'), pg_temp.sofia(-8, '12:00')),
  (pg_temp.ev(8), tests.uid('u-s02'), 'absent', tests.uid('u-officer'), pg_temp.sofia(-8, '12:00')),
  (pg_temp.ev(8), tests.uid('u-s03'), 'excused', tests.uid('u-officer'), pg_temp.sofia(-8, '12:00')),
  (pg_temp.ev(8), tests.uid('u-member'), 'present', tests.uid('u-officer'), pg_temp.sofia(-8, '12:00'));

-- ---------------------------------------------------------------------------------------------
-- Concurrency script support (committed data, cleaned up by scripts/db-slot.sh reset): a capacity-N event
-- of ch-1 organized by u-s12 and 20 eligible ch-1 members. Safe to call again with the same label.
-- ---------------------------------------------------------------------------------------------
create function tests.events_concurrency_setup(p_label text default 'a', p_capacity int default 5) returns uuid
language plpgsql as $$
declare
  v_event uuid := md5('dm:events-conc-' || p_label)::uuid;
  v_user uuid;
  n int;
begin
  perform set_config('dm.seeding', 'on', true);
  for n in 1..20 loop
    v_user := tests.uid('events-conc-user-' || n);
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, phone, phone_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            'events.conc' || n || '@example.org', '$2a$10$fixturefixturefixturefixtureOnlyForTestsNoRealPasswordHash12',
            '2025-09-01T09:00:00Z', '+359000009' || lpad(n::text, 2, '0'), '2025-09-01T09:00:00Z',
            '{"provider":"email","providers":["email"]}', '{}', '2025-09-01T09:00:00Z', '2025-09-01T09:00:00Z')
    on conflict (id) do nothing;
    insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                                member_type, status, chapter_id, joined_at, is_fictional)
    values (v_user, 'events.conc.' || n, 'Concurrent', 'Паралелен', 'Member ' || n, 'Член ' || n,
            'Concurrent Member ' || n, 'Паралелен Член ' || n, 'active', 'active', 'c0a00000-0000-4000-8000-000000000001',
            '2025-09-01', true)
    on conflict (user_id) do nothing;
  end loop;
  delete from public.rsvps where event_id = v_event;
  insert into public.events (id, status, scope, chapter_id, category, title_en, title_bg, summary_en, summary_bg, description_en, description_bg,
                             translation_status_en, translation_status_bg, starts_at, ends_at, location_name_en, location_name_bg,
                             organizer_id, created_by, capacity, participant_visibility, published_at)
  values (v_event, 'published', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'social',
          'Concurrency event ' || p_label, 'Събитие за паралелност ' || p_label, 'Fictional.', 'Измислено.', 'Fictional.', 'Измислено.',
          'reviewed', 'reviewed', internal.now() + interval '30 days', internal.now() + interval '30 days 2 hours', 'Hall', 'Зала',
          tests.uid('u-s12'), tests.uid('u-s12'), p_capacity, 'organizers', internal.now())
  on conflict (id) do update set capacity = excluded.capacity;
  return v_event;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Lint allowlist and the audited-RPC registry (read by 10_privileges and 72_meta_audit)
-- ---------------------------------------------------------------------------------------------
insert into tests.lint_allow (kind, name, domain, reason) values
  ('policy_helper', 'app.can_view_event_row', 'events', 'Row-value predicate equal to events_select_member; used by definer read RPCs and storage helpers, never per row in a policy.'),
  ('policy_helper', 'app.event_image_can_read', 'events', 'Storage policy: evaluated per object name on a small bucket.'),
  ('policy_helper', 'app.event_image_can_write', 'events', 'Storage policy: evaluated per object name on a small bucket.')
on conflict do nothing;

insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('create_event', 'event.created', 'u-s01', jsonb_build_object('p_publish', false, 'p_input', jsonb_build_object(
     'translations', jsonb_build_object('en', jsonb_build_object('title', 'Registry meta-test event', 'summary', '', 'description', '')),
     'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'meeting',
     'startsAt', '2026-09-01T15:00:00.000Z', 'endsAt', '2026-09-01T17:00:00.000Z',
     'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
     'capacity', null, 'registrationDeadline', null, 'participantVisibility', 'organizers'))),
  ('update_event', 'event.updated', 'u-s12', jsonb_build_object('p_event_id', pg_temp.ev(1), 'p_input', jsonb_build_object(
     'translations', jsonb_build_object(
       'en', jsonb_build_object('title', 'Working meeting: public speaking', 'summary', 'Registry meta-test.', 'description', 'Registry meta-test description.'),
       'bg', jsonb_build_object('title', 'Работна среща: говорене пред публика', 'summary', 'Мета тест.', 'description', 'Описание за мета тест.')),
     'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'meeting',
     'startsAt', pg_temp.sofia(5, '11:00'), 'endsAt', pg_temp.sofia(5, '13:00'),
     'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
     'capacity', null, 'registrationDeadline', null, 'participantVisibility', 'members'))),
  ('publish_event', 'event.published', 'u-s12', jsonb_build_object('p_event_id', pg_temp.ev(7))),
  ('cancel_event', 'event.cancelled', 'u-s12', jsonb_build_object('p_event_id', pg_temp.ev(9), 'p_reason', 'Registry meta-test')),
  ('set_event_capacity', 'event.capacity_changed', 'u-s12', jsonb_build_object('p_event_id', pg_temp.ev(2), 'p_capacity', 61)),
  ('set_participant_visibility', 'event.visibility_changed', 'u-s12', jsonb_build_object('p_event_id', pg_temp.ev(3), 'p_visibility', 'members')),
  ('set_event_image', 'event.updated', 'u-s12', jsonb_build_object('p_event_id', pg_temp.ev(2),
     'p_path', 'events/' || pg_temp.ev(2)::text || '/0a0b0c0d-0000-4000-8000-000000000001.webp')),
  ('record_attendance', 'attendance.recorded', 'u-officer', jsonb_build_object('p_event_id', pg_temp.ev(10),
     'p_records', jsonb_build_array(jsonb_build_object('userId', tests.uid('u-member'), 'status', 'present')))),
  ('add_event_note', 'event.note_added', 'u-s12', jsonb_build_object('p_event_id', pg_temp.ev(2), 'p_body', 'Registry meta-test note.'))
on conflict do nothing;

drop function pg_temp.sofia(int, text);
drop function pg_temp.ev(int);
drop function pg_temp.chap(int);
drop table pg_temp.ev_seed;
