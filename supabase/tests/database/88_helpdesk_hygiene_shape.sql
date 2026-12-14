-- Helpdesk hygiene: function settings and privileges, table privileges and RLS, indexes, the audit
-- registrations and the exact key sets of the DTOs (equal to the *_FIELDS of contracts/helpdesk.ts).
begin;
select plan(29);

select tests.set_now('2026-06-01 09:00:00+00');

create function pg_temp.keys_c(j jsonb) returns text[] language sql immutable as $$
  select array_agg(k order by k collate "C") from jsonb_object_keys(j) k
$$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;

create temp table band_fns on commit drop as
select p.oid, n.nspname as schema, p.proname as name
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where (n.nspname = 'public' and p.proname in ('create_ticket', 'reply_ticket', 'close_ticket', 'reopen_ticket', 'list_tickets', 'get_ticket', 'queue_counts'))
    or (n.nspname = 'internal' and p.proname like 'helpdesk\_%');

select is((select count(*)::int from band_fns where schema = 'public'), 7, 'the band holds 7 client RPCs');
select is((select count(*)::int from band_fns where schema = 'internal'), 12, 'and 12 internal helpers');
select is_empty($$ select schema || '.' || name from band_fns where not coalesce(array_to_string((select proconfig from pg_proc where oid = band_fns.oid), ',') like '%search_path=""%', false) $$,
  'every function of the band sets an empty search_path');
select is_empty($$ select schema || '.' || name from band_fns where has_function_privilege('anon', oid, 'execute') or has_function_privilege('public'::name, oid, 'execute') $$,
  'no function of the band is executable by PUBLIC or anon');
select is_empty($$ select schema || '.' || name from band_fns where schema = 'public' and not has_function_privilege('authenticated', oid, 'execute') $$,
  'every client function is executable by authenticated');
select is_empty($$ select schema || '.' || name from band_fns where schema = 'internal' and has_function_privilege('authenticated', oid, 'execute') $$,
  'no internal helper is executable by authenticated');
select is_empty($$ select b.name from band_fns b join pg_proc p on p.oid = b.oid where b.schema = 'public' and not p.prosecdef $$,
  'every client RPC is SECURITY DEFINER with an explicit gate');
select is_empty($$ select b.name from band_fns b join pg_proc p on p.oid = b.oid, lateral unnest(coalesce(p.proargnames, '{}')) a
  where b.schema = 'public' and a in ('p_uid', 'p_actor', 'p_caller', 'p_viewer', 'p_as_user', 'uid') $$, 'no client function of the band takes a caller uid');
select is_empty($$ select b.name from band_fns b join pg_proc p on p.oid = b.oid
  where p.prosrc ~* '(^|[^._a-z0-9])(now\(\)|current_date)' $$, 'no bare now() or current_date in the band');
select is((select array_agg(b.name::text order by b.name) from band_fns b join pg_proc p on p.oid = b.oid where b.schema = 'public' and 'p_request_id' = any (p.proargnames)),
  array['close_ticket', 'create_ticket', 'reopen_ticket', 'reply_ticket'], 'only the four audited writers take p_request_id');
select is((select provolatile::text from pg_proc where proname = 'get_ticket' and pronamespace = 'public'::regnamespace), 'v', 'get_ticket is volatile (it audits staff reads)');

-- tables
select is_empty($$ select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('helpdesk_tickets', 'helpdesk_messages')
  and not (c.relrowsecurity and c.relforcerowsecurity) $$, 'RLS is enabled and forced on both tables');
select is_empty($$ select table_name || ':' || privilege_type from information_schema.role_table_grants
  where table_schema = 'public' and table_name in ('helpdesk_tickets', 'helpdesk_messages')
    and grantee in ('authenticated', 'anon') and (privilege_type <> 'SELECT' or grantee = 'anon') $$, 'authenticated holds SELECT only and anon nothing');
select is_empty($$ select table_name || '.' || column_name from information_schema.column_privileges
  where table_schema = 'public' and table_name in ('helpdesk_tickets', 'helpdesk_messages')
    and grantee in ('authenticated', 'anon') and privilege_type in ('INSERT', 'UPDATE', 'REFERENCES') $$, 'no column-level write grant');
select is((select count(*)::int from pg_description d join pg_class c on c.oid = d.objoid where c.relname in ('helpdesk_tickets', 'helpdesk_messages') and d.description like 'PII%'), 2, 'both tables are commented PII');
select is_empty($$ select tablename || '.' || policyname from pg_policies where tablename in ('helpdesk_tickets', 'helpdesk_messages') and (cmd <> 'SELECT' or qual = 'true') $$, 'no write policy and no using (true)');
select is_empty($$ select con.conrelid::regclass || '.' || a.attname from pg_constraint con
  join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
  where con.contype = 'f' and con.conrelid in ('public.helpdesk_tickets'::regclass, 'public.helpdesk_messages'::regclass)
    and not exists (select 1 from pg_index i where i.indrelid = con.conrelid and i.indkey[0] = a.attnum) $$, 'every foreign key column is indexed');
select is_empty($$ select (con.confrelid::regclass)::text from pg_constraint con
  where con.contype = 'f' and con.conrelid in ('public.helpdesk_tickets'::regclass, 'public.helpdesk_messages'::regclass)
    and con.confrelid not in ('public.members'::regclass, 'public.chapters'::regclass, 'public.helpdesk_tickets'::regclass) $$, 'foreign keys reach only members, chapters and the ticket');
select is_empty($$ select 1 where exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'helpdesk_tickets' and column_name = 'body') $$, 'the ticket row holds no message text');

-- audit registration
select is((select entity_type || '/' || key_column from internal.require_audit_registry where table_name = 'public.helpdesk_tickets'::regclass), 'ticket/id', 'tickets are guarded on entity type ticket and the id');
select is((select entity_type || '/' || key_column from internal.require_audit_registry where table_name = 'public.helpdesk_messages'::regclass), 'ticket/ticket_id', 'messages are guarded on the ticket id');
select is((select allowed_actions from internal.require_audit_registry where table_name = 'public.helpdesk_tickets'::regclass),
  array['helpdesk.ticket_created', 'helpdesk.ticket_replied', 'helpdesk.ticket_closed', 'helpdesk.ticket_reopened', 'helpdesk.ticket_viewed'], 'with the five helpdesk actions');
select is((select count(*)::int from tests.audited_rpcs where rpc in ('create_ticket', 'reply_ticket', 'close_ticket', 'reopen_ticket', 'get_ticket')), 5, 'the five audited RPCs are in the registry (72_meta_audit runs them)');

-- key sets (the *_FIELDS of contracts/helpdesk.ts)
select is(pg_temp.keys_c(pg_temp.call('u-member', $$public.list_tickets('{"scope":"mine"}')$$)), array['items', 'total'], 'list_tickets returns {items, total}');
select is(pg_temp.keys_c(pg_temp.call('u-member', $$public.list_tickets('{"scope":"mine"}')$$) -> 'items' -> 0),
  array['category', 'chapterId', 'closedAt', 'createdAt', 'id', 'lastSide', 'messageCount', 'requester', 'status', 'subject', 'updatedAt'], 'a list item holds exactly the TicketSummary keys');
select is(pg_temp.keys_c(pg_temp.call('u-member', format('public.get_ticket(%L)', tests.uid('tk-member-login')))),
  array['category', 'chapterId', 'closedAt', 'createdAt', 'id', 'lastSide', 'messageCount', 'messages', 'requester', 'status', 'subject', 'updatedAt'], 'get_ticket holds exactly the TicketView keys');
select is(pg_temp.keys_c(pg_temp.call('u-member', format('public.get_ticket(%L)', tests.uid('tk-member-login'))) -> 'messages' -> 0),
  array['authorId', 'body', 'createdAt', 'id', 'side', 'ticketId'], 'a message holds exactly the TicketMessage keys');
select is(pg_temp.keys_c(pg_temp.call('u-member', format('public.get_ticket(%L)', tests.uid('tk-member-login'))) -> 'requester'), array['avatarUrl', 'displayName', 'id'], 'the requester is the person_ref set');
select is(pg_temp.keys_c(pg_temp.call('u-admin', 'public.queue_counts()')), array['answered', 'open'], 'queue_counts holds exactly open and answered');

select * from finish();
rollback;
