-- M2i.2: what the accept and renew paths write holds ids and version strings only; the audit chain stays clean; the status holds no birth date.
begin;
select plan(7);
select tests.set_now('2027-03-01T09:00:00Z');

create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
update public.member_private set birth_date = '2016-05-05' where user_id = tests.uid('u-member');
select tests.rows_as('u-s05', 'select public.consent_accept_current(array[''privacy'', ''terms''], true) as r');
select tests.rows_as('u-parent', format('select public.parent_consent_renew(%L, null, false) as r', tests.uid('u-member')));

select is((select count(*)::int from public.audit_log where seq > (select seq from audit_mark) and action = 'member.consents_reaccepted'), 2, 'two audit rows, one per call');
select is((select count(*)::int from public.audit_log where seq > (select seq from audit_mark) and action = 'member.consents_reaccepted'
            and (metadata::text || summary::text) ~* '(@|example|2016|Martin|Georgiev|Мартин|Георгиев)'), 0, 'the rows carry no name, e-mail or birth date');
select is((select count(*)::int from public.audit_log where seq > (select seq from audit_mark) and action = 'member.consents_reaccepted' and summary ->> 'key' = 'messages.audit.consentsReaccepted'), 2, 'both use the registered summary key');
select is((select array_agg(distinct k order by k) from public.audit_log l, jsonb_object_keys(l.metadata) k
            where l.seq > (select seq from audit_mark) and l.action = 'member.consents_reaccepted'), array['childId', 'kinds', 'versions'], 'metadata keys are ids, kinds and versions');
select is((select jsonb_typeof(metadata -> 'childId') from public.audit_log where seq > (select seq from audit_mark) and action = 'member.consents_reaccepted' and metadata ? 'childId'), 'string', 'the child is named by id');
select is(tests.rows_as('u-member', 'select public.consent_status() as r') -> 0 ->> 'r' ~ '(2016|birth)', false, 'a child''s status holds no birth date');
select is(internal.audit_verify(), null, 'the audit chain verifies');

select * from finish();
rollback;
