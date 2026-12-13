-- Helpdesk write RPCs: create_ticket, reply_ticket, close_ticket, reopen_ticket, plus the private helpers
-- they share with the read RPCs (…700050). Behaviour is the mock of M2b.2 (apps/member/src/data/mock/
-- repositories/helpdeskRepository.ts) and the transition table of domain/rules/helpdesk.ts.
--
-- Pattern of the foundation: identity and idempotency, validate (PT422), load and lock (PT404 mask),
-- authorize, state machine, write, audit in the same transaction, notify, return a freshly built TicketView.
-- Item-private constants stay literals here: 5 open or answered tickets per person, 50 messages per thread,
-- subject 120, message 2000 characters.
--
-- Ticket text never reaches audit_log, notifications (title, body, params) or email_outbox: audit metadata is
-- ids, the category and counts, and notifications carry no params.

-- ---------------------------------------------------------------------------------------------
-- Private helpers (no grants: only definer code reaches them)
-- ---------------------------------------------------------------------------------------------
create function internal.helpdesk_actor() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  return v_uid;
end $$;

-- A required, trimmed text of at most p_max characters (requiredText of the app schemas). Returns the
-- trimmed value, or null after adding the error to p_errors (a jsonb accumulator kept by the caller).
create function internal.helpdesk_text(p_input jsonb, p_key text, p_max int, inout p_errors jsonb, out p_value text)
language plpgsql immutable set search_path = '' as $$
begin
  p_value := case when pg_catalog.jsonb_typeof(p_input -> p_key) = 'string' then pg_catalog.regexp_replace(p_input ->> p_key, '^[[:space:]]+|[[:space:]]+$', '', 'g') else null end;
  if p_value is null or p_value = '' then
    p_errors := p_errors || pg_catalog.jsonb_build_object(p_key, 'validation.required');
    p_value := null;
  elsif char_length(p_value) > p_max then
    p_errors := p_errors || pg_catalog.jsonb_build_object(p_key, pg_catalog.jsonb_build_object('count', p_max));
    p_value := null;
  end if;
end $$;

-- Raises the accumulated field errors: the first one names the message key.
create function internal.helpdesk_raise_fields(p_errors jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  v_first jsonb;
  v_key text;
begin
  if p_errors = '{}'::jsonb then
    return;
  end if;
  select e.value into v_first from pg_catalog.jsonb_each(p_errors) e order by e.key limit 1;
  v_key := case when pg_catalog.jsonb_typeof(v_first) = 'string' then v_first #>> '{}' else 'validation.tooLong' end;
  perform internal.raise_validation(v_key, p_errors);
end $$;

-- The TicketMessage list of a ticket, oldest first (explicit key whitelist).
create function internal.helpdesk_messages_json(p_ticket uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', m.id, 'ticketId', m.ticket_id, 'authorId', m.author_id, 'side', m.side, 'body', m.body,
           'createdAt', internal.iso(m.created_at)) order by m.created_at, m.seq), '[]'::jsonb)
    from public.helpdesk_messages m where m.ticket_id = p_ticket
$$;

-- TicketSummary, or TicketView when p_with_messages (adds `messages`). Callers have checked access.
create function internal.helpdesk_ticket_json(p_ticket public.helpdesk_tickets, p_with_messages boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_json jsonb;
begin
  v_json := pg_catalog.jsonb_build_object(
    'id', p_ticket.id,
    'category', p_ticket.category,
    'subject', p_ticket.subject,
    'status', p_ticket.status,
    'requester', internal.person_ref(p_ticket.requester_id),
    'chapterId', p_ticket.chapter_id,
    'messageCount', p_ticket.message_count,
    'lastSide', coalesce(p_ticket.last_side, 'requester'),
    'createdAt', internal.iso(p_ticket.created_at),
    'updatedAt', internal.iso(p_ticket.updated_at),
    'closedAt', internal.iso(p_ticket.closed_at));
  if p_with_messages then
    v_json := v_json || pg_catalog.jsonb_build_object('messages', internal.helpdesk_messages_json(p_ticket.id));
  end if;
  return v_json;
end $$;

-- Loads a ticket the caller may read (requester, or a holder of helpdesk.answer); PT404 otherwise, the
-- existence mask. p_lock takes the row lock after the visibility check. The side the caller acts as is
-- `requester` for the owner (always) and `staff` for any other answerer (internal.helpdesk_side).
create function internal.helpdesk_load(p_ticket_id uuid, p_uid uuid, p_lock boolean) returns public.helpdesk_tickets
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.helpdesk_tickets;
begin
  select * into v_t from public.helpdesk_tickets t where t.id = p_ticket_id;
  if not found or (v_t.requester_id <> p_uid and not app.can_anywhere('helpdesk.answer')) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if p_lock then
    select * into v_t from public.helpdesk_tickets t where t.id = p_ticket_id for update;
  end if;
  return v_t;
end $$;

create function internal.helpdesk_side(p_ticket public.helpdesk_tickets, p_uid uuid) returns text
language sql immutable set search_path = '' as $$
  select case when p_ticket.requester_id = p_uid then 'requester' else 'staff' end
$$;

-- Audit entry of a ticket action: ids, category and counts only.
create function internal.helpdesk_audit(p_action text, p_summary text, p_ticket public.helpdesk_tickets, p_extra jsonb, p_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform internal.audit_append(p_action, 'ticket', p_ticket.id::text, p_ticket.chapter_id, null,
    p_summary, '{}'::jsonb,
    pg_catalog.jsonb_build_object('category', p_ticket.category, 'messageCount', p_ticket.message_count) || coalesce(p_extra, '{}'::jsonb),
    null, false, p_request_id);
end $$;

-- Generic notification: no params (the text must not leak ticket text into notifications or the outbox).
create function internal.helpdesk_notify(p_recipients uuid[], p_key text, p_ticket_id uuid, p_to_queue boolean, p_actor uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform internal.notify_users(p_recipients, 'system', p_key, '{}'::jsonb,
    pg_catalog.jsonb_build_object(
      'to', case when p_to_queue then '/helpdesk/queue?ticket=' else '/helpdesk?ticket=' end || p_ticket_id::text,
      'entityType', 'ticket', 'entityId', p_ticket_id::text),
    p_actor);
end $$;

-- Tickets one person holds in `open` or `answered`.
create function internal.helpdesk_open_count(p_requester uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.helpdesk_tickets t where t.requester_id = p_requester and t.status in ('open', 'answered')
$$;

-- One transaction-wide lock per requester, so two parallel creates or reopens cannot both pass the cap.
create function internal.helpdesk_lock_requester(p_requester uuid) returns void
language sql security definer set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('helpdesk:' || p_requester::text))
$$;

revoke all on function internal.helpdesk_actor(), internal.helpdesk_text(jsonb, text, int, jsonb),
  internal.helpdesk_raise_fields(jsonb), internal.helpdesk_messages_json(uuid),
  internal.helpdesk_ticket_json(public.helpdesk_tickets, boolean), internal.helpdesk_load(uuid, uuid, boolean), internal.helpdesk_side(public.helpdesk_tickets, uuid),
  internal.helpdesk_audit(text, text, public.helpdesk_tickets, jsonb, uuid),
  internal.helpdesk_notify(uuid[], text, uuid, boolean, uuid), internal.helpdesk_open_count(uuid),
  internal.helpdesk_lock_requester(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- create_ticket
-- ---------------------------------------------------------------------------------------------
create function public.create_ticket(p_input jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_t public.helpdesk_tickets;
  v_id uuid;
  v_errors jsonb := '{}'::jsonb;
  v_category text;
  v_subject text;
  v_body text;
begin
  v_uid := internal.helpdesk_actor();
  if internal.audit_replay(v_uid, p_request_id, 'helpdesk.ticket_created') then
    select a.entity_id::uuid into v_id from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id;
    select * into v_t from public.helpdesk_tickets t where t.id = v_id;
    return internal.helpdesk_ticket_json(v_t, true);
  end if;

  -- validate (all fields, like the zod schema of the app)
  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'object'));
  end if;
  v_category := case when pg_catalog.jsonb_typeof(p_input -> 'category') = 'string' then p_input ->> 'category' end;
  if v_category is null or v_category not in ('account', 'data', 'event', 'content', 'technical', 'other') then
    v_errors := v_errors || pg_catalog.jsonb_build_object('category', 'validation.selectOption');
  end if;
  select x.p_errors, x.p_value into v_errors, v_subject from internal.helpdesk_text(p_input, 'subject', 120, v_errors) x;
  select x.p_errors, x.p_value into v_errors, v_body from internal.helpdesk_text(p_input, 'body', 2000, v_errors) x;
  perform internal.helpdesk_raise_fields(v_errors);

  if not app.can('helpdesk.create', pg_catalog.jsonb_build_object('ownerId', v_uid)) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  perform internal.helpdesk_lock_requester(v_uid);
  if internal.helpdesk_open_count(v_uid) >= 5 then
    perform internal.raise_validation('helpdeskDb.errors.tooManyOpen', '{}'::jsonb);
  end if;

  v_id := pg_catalog.gen_random_uuid();
  insert into public.helpdesk_tickets (id, requester_id, chapter_id, category, subject, status, message_count, last_side)
  values (v_id, v_uid, (select m.chapter_id from public.members m where m.user_id = v_uid), v_category, v_subject, 'open', 1, 'requester')
  returning * into v_t;
  insert into public.helpdesk_messages (ticket_id, author_id, side, body) values (v_id, v_uid, 'requester', v_body);

  perform internal.helpdesk_audit('helpdesk.ticket_created', 'helpdeskDb.audit.created', v_t, null, p_request_id);
  perform internal.helpdesk_notify(internal.audience_with_permission('helpdesk.answer', null), 'helpdeskDb.notifications.newTicket', v_id, true, v_uid);
  return internal.helpdesk_ticket_json(v_t, true);
end $$;

-- ---------------------------------------------------------------------------------------------
-- reply_ticket
-- ---------------------------------------------------------------------------------------------
create function public.reply_ticket(p_ticket_id uuid, p_body text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_t public.helpdesk_tickets;
  v_side text;
  v_errors jsonb := '{}'::jsonb;
  v_body text;
  v_next text;
begin
  v_uid := internal.helpdesk_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'helpdesk.ticket_replied');
  select x.p_errors, x.p_value into v_errors, v_body
    from internal.helpdesk_text(pg_catalog.jsonb_build_object('body', p_body), 'body', 2000, v_errors) x;
  perform internal.helpdesk_raise_fields(v_errors);

  v_t := internal.helpdesk_load(p_ticket_id, v_uid, true);
  v_side := internal.helpdesk_side(v_t, v_uid);
  -- an answerer never replies to their own ticket (close and reopen stay allowed)
  if v_side = 'requester' and app.can_anywhere('helpdesk.answer') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'self_action');
  end if;
  if v_replay then
    return internal.helpdesk_ticket_json(v_t, true);
  end if;
  -- transition table of rules/helpdesk.ts: requester open|answered -> open, staff -> answered, closed refused
  if v_t.status = 'closed' then
    perform internal.raise_conflict('helpdeskDb.errors.invalidTransition');
  end if;
  v_next := case when v_side = 'requester' then 'open' else 'answered' end;
  if v_t.message_count >= 50 then
    perform internal.raise_conflict('helpdeskDb.errors.threadFull');
  end if;

  insert into public.helpdesk_messages (ticket_id, author_id, side, body) values (v_t.id, v_uid, v_side, v_body);
  update public.helpdesk_tickets set status = v_next, message_count = message_count + 1, last_side = v_side
   where id = v_t.id returning * into v_t;

  perform internal.helpdesk_audit('helpdesk.ticket_replied', 'helpdeskDb.audit.replied', v_t, null, p_request_id);
  if v_side = 'staff' then
    perform internal.helpdesk_notify(array[v_t.requester_id], 'helpdeskDb.notifications.staffReplied', v_t.id, false, v_uid);
  else
    perform internal.helpdesk_notify(internal.audience_with_permission('helpdesk.answer', null), 'helpdeskDb.notifications.requesterReplied', v_t.id, true, v_uid);
  end if;
  return internal.helpdesk_ticket_json(v_t, true);
end $$;

-- ---------------------------------------------------------------------------------------------
-- close_ticket and reopen_ticket (share everything but the transition and the notification)
-- ---------------------------------------------------------------------------------------------
create function public.close_ticket(p_ticket_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_t public.helpdesk_tickets;
  v_side text;
begin
  v_uid := internal.helpdesk_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'helpdesk.ticket_closed');
  v_t := internal.helpdesk_load(p_ticket_id, v_uid, true);
  v_side := internal.helpdesk_side(v_t, v_uid);
  if v_replay then
    return internal.helpdesk_ticket_json(v_t, true);
  end if;
  if v_t.status = 'closed' then
    perform internal.raise_conflict('helpdeskDb.errors.invalidTransition');
  end if;
  update public.helpdesk_tickets set status = 'closed', closed_at = internal.now() where id = v_t.id returning * into v_t;
  perform internal.helpdesk_audit('helpdesk.ticket_closed', 'helpdeskDb.audit.closed', v_t, null, p_request_id);
  if v_side = 'staff' then
    perform internal.helpdesk_notify(array[v_t.requester_id], 'helpdeskDb.notifications.closed', v_t.id, false, v_uid);
  end if;
  return internal.helpdesk_ticket_json(v_t, true);
end $$;

create function public.reopen_ticket(p_ticket_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_t public.helpdesk_tickets;
  v_side text;
begin
  v_uid := internal.helpdesk_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'helpdesk.ticket_reopened');
  v_t := internal.helpdesk_load(p_ticket_id, v_uid, true);
  v_side := internal.helpdesk_side(v_t, v_uid);
  if v_replay then
    return internal.helpdesk_ticket_json(v_t, true);
  end if;
  if v_t.status <> 'closed' then
    perform internal.raise_conflict('helpdeskDb.errors.invalidTransition');
  end if;
  -- the reopened ticket counts toward the requester's cap (checked after the state check)
  perform internal.helpdesk_lock_requester(v_t.requester_id);
  if internal.helpdesk_open_count(v_t.requester_id) >= 5 then
    perform internal.raise_validation('helpdeskDb.errors.tooManyOpen', '{}'::jsonb);
  end if;
  update public.helpdesk_tickets set status = 'open', closed_at = null where id = v_t.id returning * into v_t;
  perform internal.helpdesk_audit('helpdesk.ticket_reopened', 'helpdeskDb.audit.reopened', v_t, null, p_request_id);
  if v_side = 'requester' then
    perform internal.helpdesk_notify(internal.audience_with_permission('helpdesk.answer', null), 'helpdeskDb.notifications.reopened', v_t.id, true, v_uid);
  else
    perform internal.helpdesk_notify(array[v_t.requester_id], 'helpdeskDb.notifications.reopened', v_t.id, false, v_uid);
  end if;
  return internal.helpdesk_ticket_json(v_t, true);
end $$;

revoke all on function public.create_ticket(jsonb, uuid), public.reply_ticket(uuid, text, uuid),
  public.close_ticket(uuid, uuid), public.reopen_ticket(uuid, uuid) from public, anon;
grant execute on function public.create_ticket(jsonb, uuid), public.reply_ticket(uuid, text, uuid),
  public.close_ticket(uuid, uuid), public.reopen_ticket(uuid, uuid) to authenticated;
