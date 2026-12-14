-- Helpdesk read RPCs: list_tickets, get_ticket and queue_counts. Definer functions with an explicit gate and
-- an exact-key jsonb builder (no to_jsonb of a row). get_ticket is volatile on purpose: an answerer who reads
-- another person's ticket writes one helpdesk.ticket_viewed audit entry (ids only), as get_member does for
-- member.private_viewed. Lists and counts are not audited.

-- ---------------------------------------------------------------------------------------------
-- list_tickets(p_query) -> {items, total}
--   scope  'mine' | 'queue' (queue needs helpdesk.answer, PT403 otherwise)
--   status 'all' | open | answered | closed      category 'all' | one of the six
--   search subject and message text (case-insensitive, % and _ are literal)
--   limit  default 50, at most 100               offset default 0
-- mine: newest first. queue: open tickets first, the longest-waiting first; the rest newest first.
-- ---------------------------------------------------------------------------------------------
create function public.list_tickets(p_query jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_q jsonb := coalesce(p_query, '{}'::jsonb);
  v_scope text;
  v_status text;
  v_category text;
  v_search text;
  v_pattern text;
  v_limit int := 50;
  v_offset int := 0;
  v_total int;
  v_items jsonb;
begin
  v_uid := internal.helpdesk_actor();
  if pg_catalog.jsonb_typeof(v_q) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('query', 'object'));
  end if;
  v_scope := case when pg_catalog.jsonb_typeof(v_q -> 'scope') = 'string' then v_q ->> 'scope' end;
  if v_scope is null or v_scope not in ('mine', 'queue') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('scope', 'validation.selectOption'));
  end if;
  v_status := coalesce(case when pg_catalog.jsonb_typeof(v_q -> 'status') = 'string' then v_q ->> 'status' end, 'all');
  if v_status not in ('all', 'open', 'answered', 'closed') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('status', 'validation.selectOption'));
  end if;
  v_category := coalesce(case when pg_catalog.jsonb_typeof(v_q -> 'category') = 'string' then v_q ->> 'category' end, 'all');
  if v_category not in ('all', 'account', 'data', 'event', 'content', 'technical', 'other') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('category', 'validation.selectOption'));
  end if;
  if v_q ? 'limit' and pg_catalog.jsonb_typeof(v_q -> 'limit') = 'number' then
    v_limit := greatest(1, least(100, floor((v_q ->> 'limit')::numeric)::int));
  elsif v_q ? 'limit' and pg_catalog.jsonb_typeof(v_q -> 'limit') <> 'null' then
    perform internal.raise_validation('validation.invalidNumber', pg_catalog.jsonb_build_object('limit', 'validation.invalidNumber'));
  end if;
  if v_q ? 'offset' and pg_catalog.jsonb_typeof(v_q -> 'offset') = 'number' then
    v_offset := greatest(0, floor((v_q ->> 'offset')::numeric)::int);
  elsif v_q ? 'offset' and pg_catalog.jsonb_typeof(v_q -> 'offset') <> 'null' then
    perform internal.raise_validation('validation.invalidNumber', pg_catalog.jsonb_build_object('offset', 'validation.invalidNumber'));
  end if;
  v_search := nullif(btrim(coalesce(case when pg_catalog.jsonb_typeof(v_q -> 'search') = 'string' then v_q ->> 'search' end, '')), '');
  v_pattern := case when v_search is null then null
    else '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  if v_scope = 'queue' and not app.can_anywhere('helpdesk.answer') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;

  select count(*)::int into v_total
    from public.helpdesk_tickets t
   where (v_scope = 'queue' or t.requester_id = v_uid)
     and (v_status = 'all' or t.status = v_status)
     and (v_category = 'all' or t.category = v_category)
     and (v_pattern is null
          or t.subject ilike v_pattern escape '\'
          or exists (select 1 from public.helpdesk_messages m where m.ticket_id = t.id and m.body ilike v_pattern escape '\'));

  select coalesce(pg_catalog.jsonb_agg(internal.helpdesk_ticket_json(s.tk, false) order by s.k1, s.k2, s.k3, s.id), '[]'::jsonb)
    into v_items
    from (select t as tk, t.id, k.k1, k.k2, k.k3
            from public.helpdesk_tickets t
           cross join lateral (select
                 case when v_scope = 'queue' and t.status = 'open' then 0 else 1 end as k1,
                 case when v_scope = 'queue' and t.status = 'open' then extract(epoch from t.updated_at) else 0 end as k2,
                 case when v_scope = 'queue' and t.status = 'open' then 0 else -extract(epoch from t.updated_at) end as k3) k
           where (v_scope = 'queue' or t.requester_id = v_uid)
             and (v_status = 'all' or t.status = v_status)
             and (v_category = 'all' or t.category = v_category)
             and (v_pattern is null
                  or t.subject ilike v_pattern escape '\'
                  or exists (select 1 from public.helpdesk_messages m where m.ticket_id = t.id and m.body ilike v_pattern escape '\'))
           order by k.k1, k.k2, k.k3, t.id
           limit v_limit offset v_offset) s;
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total);
end $$;

-- ---------------------------------------------------------------------------------------------
-- get_ticket(p_ticket_id) -> TicketView (messages oldest first). PT404 when unreadable.
-- VOLATILE: an answerer reading another person's ticket appends one helpdesk.ticket_viewed entry.
-- ---------------------------------------------------------------------------------------------
create function public.get_ticket(p_ticket_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_t public.helpdesk_tickets;
  v_side text;
begin
  v_uid := internal.helpdesk_actor();
  v_t := internal.helpdesk_load(p_ticket_id, v_uid, false);
  v_side := internal.helpdesk_side(v_t, v_uid);
  if v_side = 'staff' then
    perform internal.helpdesk_audit('helpdesk.ticket_viewed', 'helpdeskDb.audit.viewed', v_t,
      pg_catalog.jsonb_build_object('requesterId', v_t.requester_id), null);
  end if;
  return internal.helpdesk_ticket_json(v_t, true);
end $$;

-- ---------------------------------------------------------------------------------------------
-- queue_counts() -> {open, answered}; answerers only (PT403 otherwise).
-- ---------------------------------------------------------------------------------------------
create function public.queue_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.helpdesk_actor();
  if not app.can_anywhere('helpdesk.answer') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return (select pg_catalog.jsonb_build_object(
            'open', count(*) filter (where t.status = 'open'),
            'answered', count(*) filter (where t.status = 'answered'))
            from public.helpdesk_tickets t);
end $$;

revoke all on function public.list_tickets(jsonb), public.get_ticket(uuid), public.queue_counts() from public, anon;
grant execute on function public.list_tickets(jsonb), public.get_ticket(uuid), public.queue_counts() to authenticated;
