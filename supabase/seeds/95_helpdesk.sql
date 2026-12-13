-- Helpdesk fixtures (fictional): the four tickets of the mock seed (tk-member-login, tk-parent-link,
-- tk-treasurer-event, tk-officer-export) with their seven messages, the audited-RPC registry rows and the
-- lint allowlist rows (none needed: every policy helper is an InitPlan). Personas come from 20_fixtures_core
-- only; ids are tests.uid(<mock id>). Like the mock, the seed writes no notifications and no audit rows.
-- Tickets and messages are guarded by internal.require_audit; the seed gate exempts this file.
-- SET LOCAL: the gate must still be on when the deferred audit guard runs at commit; both revert on commit.
set local dm.seeding = 'on';
set local dm.test_now = '2026-06-01T09:00:00Z';

create function pg_temp.ago(h int) returns timestamptz language sql as $$
  select timestamptz '2026-06-01T09:00:00Z' - make_interval(hours => h)
$$;

-- id, requester, category, subject, status, hours ago of the first and the last message
create temp table tk_seed as
select * from (values
  ('tk-member-login', 'u-member', 'account', 'Cannot sign in after changing my phone / Не мога да вляза след смяна на телефона', 'answered', 74, 52),
  ('tk-parent-link', 'u-parent', 'data', 'My son''s profile is not linked / Профилът на сина ми не е свързан', 'open', 120, 120),
  ('tk-treasurer-event', 'u-treasurer', 'event', 'Event date shown wrongly / Грешна дата на събитие', 'open', 30, 30),
  ('tk-officer-export', 'u-officer', 'technical', 'Roster export does not download / Експортът на списъка не се изтегля', 'closed', 240, 200)
) as t (id, requester, category, subject, status, first_h, last_h);

-- ticket, n, side, author, body, hours ago
create temp table tkm_seed as
select * from (values
  ('tk-member-login', 1, 'requester', 'u-member', 'I changed my phone number and cannot sign in. / Смених телефонния си номер и не мога да вляза.', 74),
  ('tk-member-login', 2, 'staff', 'u-admin', 'Sign in with your e-mail address; the phone is only used for codes. / Влезте с имейл адреса си; телефонът се ползва само за кодове.', 52),
  ('tk-parent-link', 1, 'requester', 'u-parent', 'I cannot see my son''s events. Please check the link between our profiles. / Не виждам събитията на сина ми. Проверете връзката между профилите ни.', 120),
  ('tk-treasurer-event', 1, 'requester', 'u-treasurer', 'The date of our fundraiser looks one day off. / Датата на нашата кампания изглежда с един ден разлика.', 30),
  ('tk-officer-export', 1, 'requester', 'u-officer', 'The roster export button does nothing. / Бутонът за експорт на списъка не работи.', 240),
  ('tk-officer-export', 2, 'staff', 'u-admin', 'We fixed it; please try again. / Поправихме го; опитайте отново.', 220),
  ('tk-officer-export', 3, 'requester', 'u-officer', 'Works now, thank you. / Работи, благодаря.', 200)
) as m (ticket, n, side, author, body, hours);

insert into public.helpdesk_tickets (id, requester_id, chapter_id, category, subject, status, message_count, last_side, created_at, updated_at, closed_at)
select tests.uid(s.id), tests.uid(s.requester), m.chapter_id, s.category, s.subject, s.status,
       (select count(*)::int from tkm_seed x where x.ticket = s.id),
       (select x.side from tkm_seed x where x.ticket = s.id order by x.n desc limit 1),
       pg_temp.ago(s.first_h), pg_temp.ago(s.last_h), case when s.status = 'closed' then pg_temp.ago(s.last_h) end
  from tk_seed s
  join public.members m on m.user_id = tests.uid(s.requester);

insert into public.helpdesk_messages (id, ticket_id, author_id, side, body, created_at)
select tests.uid(m.ticket || '-m' || m.n), tests.uid(m.ticket), tests.uid(m.author), m.side, m.body, pg_temp.ago(m.hours)
  from tkm_seed m;

-- ---------------------------------------------------------------------------------------------
-- The audited-RPC registry (read by 72_meta_audit; arguments with the prefix uid: are fixture ids)
-- ---------------------------------------------------------------------------------------------
insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('create_ticket', 'helpdesk.ticket_created', 'u-member', jsonb_build_object('p_input', jsonb_build_object(
     'category', 'other', 'subject', 'Registry meta-test ticket', 'body', 'Registry meta-test body.'))),
  ('reply_ticket', 'helpdesk.ticket_replied', 'u-admin', jsonb_build_object('p_ticket_id', 'uid:tk-parent-link', 'p_body', 'Registry meta-test reply.')),
  ('close_ticket', 'helpdesk.ticket_closed', 'u-admin', jsonb_build_object('p_ticket_id', 'uid:tk-treasurer-event')),
  ('reopen_ticket', 'helpdesk.ticket_reopened', 'u-officer', jsonb_build_object('p_ticket_id', 'uid:tk-officer-export')),
  ('get_ticket', 'helpdesk.ticket_viewed', 'u-admin', jsonb_build_object('p_ticket_id', 'uid:tk-member-login'))
on conflict do nothing;

drop function pg_temp.ago(int);
drop table pg_temp.tk_seed;
drop table pg_temp.tkm_seed;
