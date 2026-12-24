-- Service functions of the dues band (M2f.1), executable by service_role only: attaching the provider's session id, applying
-- a provider event (Stripe's webhook) and loading the old debts (the import script). Each takes its own checks; none trusts a
-- client value for an amount.

create function public.service_dues_session_attach(p_session uuid, p_provider_session_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.dues_provider_sessions%rowtype;
begin
  if p_provider_session_id is null or pg_catalog.btrim(p_provider_session_id) = '' or pg_catalog.char_length(p_provider_session_id) > 255 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('providerSessionId', 'invalid'));
  end if;
  select * into v from public.dues_provider_sessions x where x.id = p_session for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v.state <> 'pending' or (v.provider_session_id is not null and v.provider_session_id <> p_provider_session_id) then
    perform internal.raise_conflict('dues.errors.sessionState');
  end if;
  update public.dues_provider_sessions set provider_session_id = p_provider_session_id where id = v.id;
  return pg_catalog.jsonb_build_object('sessionId', v.id, 'state', v.state);
end $$;

-- A provider event. A replay (the same event id) is ignored whatever else happens; the event row is written once, at the end. The
-- payment is applied only when the session is pending, the amount equals the amount of the session (computed in SQL when
-- the checkout was prepared), the currency is EUR; anything else is rejected, written down and alerted. Metadata is never
-- trusted for the amount.
create function public.service_dues_provider_event(
  p_event_id text, p_type text, p_provider_session_id text, p_amount_cents bigint, p_currency text, p_provider_ref text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_event uuid;
  v public.dues_provider_sessions%rowtype;
  s record;
  v_chapter uuid;
  v_account uuid;
  v_state text;
  v_reason text;
  v_pay uuid;
  v_found boolean;
begin
  if p_event_id is null or pg_catalog.btrim(p_event_id) = '' or p_type is null or pg_catalog.btrim(p_type) = '' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('event', 'invalid'));
  end if;
  -- events are append-only: one row is written at the end, once the outcome is known; the lock keeps a repeat from racing
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dues_event:' || p_event_id));
  if exists (select 1 from public.dues_provider_events e where e.provider_event_id = p_event_id) then
    return pg_catalog.jsonb_build_object('state', 'ignored', 'reason', 'replay', 'paymentId', null);
  end if;
  select * into v from public.dues_provider_sessions x where x.provider_session_id = p_provider_session_id for update;
  v_found := found;
  if v_found then
    select * into s from internal.dues_subject(v.person_id, v.user_id);
    v_chapter := s.chapter_id;
    v_account := s.account_id;
  end if;

  if p_type = 'charge.refunded' then
    v_state := 'rejected';
    v_reason := 'refund_manual';
  elsif not v_found then
    v_state := 'rejected';
    v_reason := 'unknown_session';
  elsif p_type in ('checkout.session.completed', 'checkout.session.async_payment_succeeded') then
    if v.state <> 'pending' then
      v_state := 'rejected';
      v_reason := 'session_not_pending';
    elsif p_amount_cents is distinct from v.amount_cents then
      v_state := 'rejected';
      v_reason := 'amount_mismatch';
    elsif pg_catalog.upper(coalesce(p_currency, '')) <> 'EUR' then
      v_state := 'rejected';
      v_reason := 'currency_mismatch';
    else
      v_pay := internal.dues_apply_payment(v.person_id, v.user_id, v.ledger, 'stripe', v.amount_cents, internal.sofia_date(), v.reference, null,
                                           v.created_by, null, v.id, p_provider_ref, 'dues.provider_event_applied', null, null);
      update public.dues_provider_sessions set state = 'paid' where id = v.id;
      v_state := 'applied';
    end if;
  elsif p_type = 'checkout.session.expired' then
    if v.state = 'pending' then
      update public.dues_provider_sessions set state = 'expired' where id = v.id;
      perform internal.audit_append('dues.provider_event_applied', 'payment', v.id::text, v_chapter, v_account, 'dues.audit.providerEventApplied', '{}',
        pg_catalog.jsonb_build_object('sessionId', v.id, 'type', p_type), null, true);
      v_state := 'applied';
    else
      v_state := 'ignored';
      v_reason := 'session_not_pending';
    end if;
  else
    v_state := 'ignored';
    v_reason := 'unhandled_type';
  end if;

  insert into public.dues_provider_events (provider_event_id, type, state, reason, session_id, amount_cents)
  values (p_event_id, p_type, v_state, v_reason, case when v_found then v.id end, p_amount_cents) returning id into v_event;
  if v_state = 'rejected' then
    if v_found and v_reason <> 'refund_manual' and v.state = 'pending' then
      update public.dues_provider_sessions set state = 'rejected' where id = v.id;
    end if;
    perform internal.audit_append('dues.provider_event_rejected', 'payment', coalesce(v.id, v_event)::text, v_chapter, v_account,
      'dues.audit.providerEventRejected', '{}',
      pg_catalog.jsonb_build_object('eventId', v_event, 'type', p_type, 'reason', v_reason, 'amountCents', p_amount_cents), null, true);
    perform internal.notify_users(internal.audience_with_permission('payment.record', null), 'account', 'dues.notifications.eventRejected',
      pg_catalog.jsonb_build_object('reason', v_reason, 'amountCents', p_amount_cents),
      pg_catalog.jsonb_build_object('to', '/treasury?tab=payments'), null, 'dues:event:' || v_event::text);
  end if;
  return pg_catalog.jsonb_build_object('state', v_state, 'reason', v_reason, 'paymentId', v_pay);
end $$;

-- The old debts: rows {personKey, year|null, kind, amountMinor, currency, note}. SQL resolves personKey to a person (DeM ID,
-- case-insensitive, or the import key, `ledger-row-<n>` for a person made from the ledger), converts leva at the fixed rate
-- 1.95583 rounded half up and keeps the original. Unknown keys go to dues_legacy_unmatched (key and kind only, no name).
-- Idempotent on (batch, person, year, kind, amount).
create function public.service_dues_import_legacy(p_batch jsonb, p_actor uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch uuid;
  v_n int;
  v_i int;
  e jsonb;
  v_key text;
  v_year int;
  v_kind text;
  v_minor bigint;
  v_cur text;
  v_person uuid;
  v_cents bigint;
  v_loaded int := 0;
  v_dup int := 0;
  v_unmatched int := 0;
  v_replay boolean;
  v_ins int;
begin
  if not internal.people_actor_ok(p_actor, 'system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(p_actor, p_request_id, 'dues.legacy_imported');
  if p_batch is null or pg_catalog.jsonb_typeof(p_batch) <> 'array' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('batch', 'array'));
  end if;
  v_n := pg_catalog.jsonb_array_length(p_batch);
  if v_n < 1 or v_n > 200 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('batch', 'size'));
  end if;
  -- the batch id is the request id: a repeated batch changes nothing
  v_batch := coalesce(p_request_id, extensions.gen_random_uuid());
  -- Pass 1: validate every row before any write.
  for v_i in 0 .. v_n - 1 loop
    e := p_batch -> v_i;
    if pg_catalog.jsonb_typeof(e) <> 'object' or coalesce(e ->> 'personKey', '') = ''
       or coalesce(e ->> 'kind', '') not in ('opening', 'charge', 'payment')
       or coalesce(e ->> 'currency', '') not in ('EUR', 'BGN')
       or coalesce(e ->> 'amountMinor', '') !~ '^[0-9]{1,12}$' or (e ->> 'amountMinor')::bigint <= 0
       or (e ->> 'kind' = 'opening' and e -> 'year' <> 'null'::jsonb and e ? 'year')
       or (e ->> 'kind' <> 'opening' and (coalesce(e ->> 'year', '') !~ '^20[0-9]{2}$' or (e ->> 'year')::int not between 2022 and 2026))
       or pg_catalog.char_length(coalesce(e ->> 'note', '')) > 200 then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i));
    end if;
  end loop;
  if v_replay then
    return pg_catalog.jsonb_build_object('loaded', 0, 'duplicates', v_n, 'unmatched', 0);
  end if;
  for v_i in 0 .. v_n - 1 loop
    e := p_batch -> v_i;
    v_key := e ->> 'personKey';
    v_kind := e ->> 'kind';
    v_year := case when v_kind = 'opening' then null else (e ->> 'year')::int end;
    v_minor := (e ->> 'amountMinor')::bigint;
    v_cur := e ->> 'currency';
    select p.id into v_person from public.person_records p
     where pg_catalog.upper(p.dem_id) = pg_catalog.upper(v_key) or p.import_key = v_key
     order by (pg_catalog.upper(p.dem_id) = pg_catalog.upper(v_key)) desc limit 1;
    if v_person is null then
      insert into public.dues_legacy_unmatched (import_batch, row, reason)
      values (v_batch, pg_catalog.jsonb_build_object('personKey', v_key, 'kind', v_kind), 'unknown_person_key');
      v_unmatched := v_unmatched + 1;
      continue;
    end if;
    v_cents := case when v_cur = 'EUR' then v_minor else (2 * v_minor * 100000 + 195583) / (2 * 195583) end;
    if v_cents <= 0 then
      v_cents := 1;
    end if;
    insert into public.dues_legacy_entries (person_id, year, kind, amount_cents, original_minor, original_currency, source_note, import_batch)
    values (v_person, v_year, v_kind, v_cents, v_minor, v_cur, nullif(pg_catalog.btrim(coalesce(e ->> 'note', '')), ''), v_batch)
    on conflict (import_batch, person_id, (coalesce(year, 0)), kind, amount_cents) do nothing;
    get diagnostics v_ins = row_count;
    if v_ins = 1 then
      v_loaded := v_loaded + 1;
    else
      v_dup := v_dup + 1;
    end if;
  end loop;
  perform internal.audit_append('dues.legacy_imported', 'dues_charge', v_batch::text, null, null, 'dues.audit.legacyImported', '{}',
    pg_catalog.jsonb_build_object('batchId', v_batch, 'loaded', v_loaded, 'duplicates', v_dup, 'unmatched', v_unmatched), p_actor, false, p_request_id);
  return pg_catalog.jsonb_build_object('loaded', v_loaded, 'duplicates', v_dup, 'unmatched', v_unmatched);
end $$;

revoke all on function public.service_dues_session_attach(uuid, text), public.service_dues_provider_event(text, text, text, bigint, text, text),
  public.service_dues_import_legacy(jsonb, uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_dues_session_attach(uuid, text), public.service_dues_provider_event(text, text, text, bigint, text, text),
  public.service_dues_import_legacy(jsonb, uuid, uuid) to service_role;
