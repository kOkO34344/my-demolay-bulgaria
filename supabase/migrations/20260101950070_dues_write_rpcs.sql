-- Write RPCs of the dues band (M2f.1). Every refusal happens before any write; every write is audited in the same
-- transaction with ids, cents and codes only (never a name, an e-mail or free text). A repeated request id is a replay: the
-- checks run, nothing is written, and a fresh answer is built.

-- The caller of a write RPC: signed in and active.
create function internal.dues_caller() returns uuid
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

-- R12: the next receipt number of the year, gapless: the counter row is locked in the issuing transaction and a rollback
-- gives the number back (a sequence would skip it).
create function internal.dues_next_receipt_number(p_year int) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_no int;
begin
  insert into public.dues_receipt_counters (year, last_no) values (p_year, 0) on conflict (year) do nothing;
  update public.dues_receipt_counters set last_no = last_no + 1 where year = p_year returning last_no into v_no;
  return 'DM-R-' || pg_catalog.lpad(p_year::text, 4, '0') || '-' || pg_catalog.lpad(v_no::text, 6, '0');
end $$;

-- The one place a payment is written: the payment, its numbered receipt, the audit rows and the message to the payer set.
-- Called by the RPC of the Treasurer and by the provider event; both did their own checks. The subject row is locked first.
create function internal.dues_apply_payment(
  p_person uuid, p_user uuid, p_ledger text, p_method text, p_amount bigint, p_received_on date, p_reference text, p_note text,
  p_paid_by uuid, p_recorded_by uuid, p_session uuid, p_provider_ref text, p_action text, p_actor uuid, p_request_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_key uuid := coalesce(p_person, p_user);
  s record;
  v_pool bigint;
  v_pay uuid;
  v_rec uuid;
  v_number text;
  v_from date;
  v_to date;
  v_purpose text := case when p_ledger = 'legacy' then 'old_debts' else 'dues' end;
begin
  if p_person is not null then
    perform 1 from public.person_records x where x.id = p_person for update;
  else
    perform 1 from public.members x where x.user_id = p_user for update;
  end if;
  select * into s from internal.dues_subject(p_person, p_user);
  v_pool := internal.dues_pool(v_key);
  insert into public.dues_payments (person_id, user_id, ledger, method, amount_cents, received_on, reference, session_id, provider_ref,
                                    paid_by, recorded_by, note)
  values (p_person, p_user, p_ledger, p_method, p_amount, p_received_on, nullif(pg_catalog.btrim(p_reference), ''), p_session,
          p_provider_ref, p_paid_by, p_recorded_by, nullif(pg_catalog.btrim(p_note), ''))
  returning id into v_pay;
  if p_ledger = 'current' then
    select pp.period_from, pp.period_to into v_from, v_to from internal.dues_payment_periods(v_key, v_pool, p_amount) pp;
  end if;
  v_number := internal.dues_next_receipt_number(pg_catalog.date_part('year', internal.sofia_date())::int);
  insert into public.dues_receipts (payment_id, number, purpose, period_from, period_to)
  values (v_pay, v_number, v_purpose, v_from, v_to) returning id into v_rec;
  perform internal.audit_append(p_action, 'payment', v_pay::text, s.chapter_id, s.account_id,
    case when p_action = 'dues.payment_recorded' then 'dues.audit.paymentRecorded' else 'dues.audit.providerEventApplied' end, '{}',
    pg_catalog.jsonb_build_object('paymentId', v_pay, 'amountCents', p_amount, 'ledger', p_ledger, 'method', p_method),
    p_actor, p_actor is null, p_request_id);
  perform internal.audit_append('dues.receipt_issued', 'dues_receipt', v_rec::text, s.chapter_id, s.account_id,
    'dues.audit.receiptIssued', '{}', pg_catalog.jsonb_build_object('receiptId', v_rec, 'paymentId', v_pay),
    p_actor, p_actor is null);
  perform internal.notify_users(internal.dues_payer_set(s.account_id), 'account', 'dues.notifications.paymentRecorded',
    pg_catalog.jsonb_build_object('amountCents', p_amount, 'receiptNumber', v_number, 'ledger', p_ledger),
    pg_catalog.jsonb_build_object('to', '/dues/receipt/' || v_pay::text, 'entityType', 'payment', 'entityId', v_pay::text),
    p_actor, 'dues:payment:' || v_pay::text);
  return v_pay;
end $$;

-- A payment as the Treasurer's dialog and the payer's history read it.
create function internal.dues_payment_json(p_payment uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p.id, 'ledger', p.ledger, 'method', p.method, 'amountCents', p.amount_cents, 'receivedOn', p.received_on,
    'reference', p.reference, 'state', p.state, 'note', p.note, 'receiptNumber', r.number, 'receiptState', r.state)
    from public.dues_payments p left join public.dues_receipts r on r.payment_id = p.id where p.id = p_payment
$$;

create function public.dues_set_plan(p_person uuid, p_cadence text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  v_person uuid;
  v_user uuid;
  s record;
  v_key uuid;
  v_replay boolean;
  v_from date;
  v_settings public.dues_settings%rowtype;
  v_id uuid;
begin
  if p_cadence is null or p_cadence not in ('monthly', 'quarterly', 'yearly') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('cadence', 'invalid'));
  end if;
  select r.person_id, r.user_id into v_person, v_user from internal.dues_resolve(coalesce(p_person, v_uid)) r;
  select * into s from internal.dues_subject(v_person, v_user);
  if not found or not internal.dues_can_pay(v_uid, s.account_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not internal.dues_type_owes(s.stored_type, s.birth_date) then
    perform internal.raise_conflict('dues.errors.notOwed');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'dues.plan_set');
  v_key := coalesce(v_person, v_user);
  select * into v_settings from public.dues_settings;
  -- R5: the plan applies from the first month that has no charge yet
  select coalesce(pg_catalog.max(c.period_end) + 1, v_settings.start_month) into v_from
    from public.dues_charges c where c.subject_key = v_key and c.state = 'open';
  v_from := greatest(v_from, v_settings.start_month);
  if v_replay then
    return pg_catalog.jsonb_build_object('cadence', p_cadence, 'effectiveFrom', v_from);
  end if;
  insert into public.dues_plans (person_id, user_id, cadence, effective_from, chosen_by)
  values (v_person, v_user, p_cadence, v_from, v_uid) returning id into v_id;
  perform internal.audit_append('dues.plan_set', 'dues_plan', v_id::text, s.chapter_id, s.account_id, 'dues.audit.planSet', '{}',
    pg_catalog.jsonb_build_object('planId', v_id, 'cadence', p_cadence, 'effectiveFrom', v_from), v_uid, false, p_request_id);
  return pg_catalog.jsonb_build_object('cadence', p_cadence, 'effectiveFrom', v_from);
end $$;

create function public.dues_record_payment(
  p_person uuid, p_ledger text, p_method text, p_amount_cents bigint, p_received_on date, p_reference text default null,
  p_note text default null, p_confirm_duplicate boolean default false, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  v_person uuid;
  v_user uuid;
  s record;
  v_key uuid;
  v_replay boolean;
  v_pay uuid;
  v_ref text := nullif(pg_catalog.btrim(coalesce(p_reference, '')), '');
begin
  if p_amount_cents is null or p_amount_cents <= 0 then
    perform internal.raise_validation('dues.errors.badAmount', pg_catalog.jsonb_build_object('amountCents', 'positive'));
  end if;
  if p_ledger is null or p_ledger not in ('current', 'legacy') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('ledger', 'invalid'));
  end if;
  if p_method is null or p_method not in ('bank_transfer', 'cash') then
    perform internal.raise_validation('dues.errors.methodNotAllowed', pg_catalog.jsonb_build_object('method', 'invalid'));
  end if;
  if p_received_on is null or p_received_on > internal.sofia_date() then
    perform internal.raise_validation('dues.errors.futureDate', pg_catalog.jsonb_build_object('receivedOn', 'future'));
  end if;
  if pg_catalog.char_length(coalesce(p_note, '')) > 200 or pg_catalog.char_length(coalesce(v_ref, '')) > 80 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('note', 'tooLong'));
  end if;
  select r.person_id, r.user_id into v_person, v_user from internal.dues_resolve(p_person) r;
  select * into s from internal.dues_subject(v_person, v_user);
  if not found or not (internal.dues_can_read(v_uid, s.chapter_id) or internal.dues_can_record(v_uid, s.chapter_id)) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not internal.dues_can_record(v_uid, s.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p_ledger = 'legacy' and v_person is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('ledger', 'noOldDebts'));
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'dues.payment_recorded');
  v_key := coalesce(v_person, v_user);
  if v_replay then
    return (select internal.dues_payment_json(p.id) from public.dues_payments p
             where p.subject_key = v_key and p.recorded_by = v_uid and p.amount_cents = p_amount_cents
               and p.received_on = p_received_on order by p.created_at desc limit 1);
  end if;
  -- lock the person, then the duplicate guard: the same person, amount, date and reference
  if v_person is not null then
    perform 1 from public.person_records x where x.id = v_person for update;
  else
    perform 1 from public.members x where x.user_id = v_user for update;
  end if;
  if not p_confirm_duplicate and exists (
       select 1 from public.dues_payments p
        where p.subject_key = v_key and p.state = 'valid' and p.ledger = p_ledger and p.amount_cents = p_amount_cents
          and p.received_on = p_received_on and coalesce(p.reference, '') = coalesce(v_ref, '')) then
    perform internal.raise_conflict('dues.errors.duplicatePayment');
  end if;
  v_pay := internal.dues_apply_payment(v_person, v_user, p_ledger, p_method, p_amount_cents, p_received_on, v_ref, p_note,
                                       null, v_uid, null, null, 'dues.payment_recorded', v_uid, p_request_id);
  return internal.dues_payment_json(v_pay);
end $$;

create function public.dues_void_payment(p_payment uuid, p_reason text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  p public.dues_payments%rowtype;
  s record;
  v_replay boolean;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
begin
  select * into p from public.dues_payments x where x.id = p_payment for update;
  if found then
    select * into s from internal.dues_subject(p.person_id, p.user_id);
  end if;
  if not found or not (internal.dues_can_read(v_uid, s.chapter_id) or internal.dues_can_record(v_uid, s.chapter_id)) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not internal.dues_can_record_national(v_uid) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if pg_catalog.char_length(v_reason) < app.limit('MIN_REASON_LENGTH') or pg_catalog.char_length(v_reason) > 200 then
    perform internal.raise_validation('dues.errors.reasonRequired', pg_catalog.jsonb_build_object('reason', 'length'));
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'dues.payment_voided');
  if v_replay then
    return internal.dues_payment_json(p.id);
  end if;
  if p.state = 'void' then
    perform internal.raise_conflict('dues.errors.alreadyVoid');
  end if;
  update public.dues_payments set state = 'void', void_reason = v_reason, voided_by = v_uid, voided_at = internal.now() where id = p.id;
  update public.dues_receipts set state = 'cancelled', cancelled_at = internal.now() where payment_id = p.id;
  perform internal.audit_append('dues.payment_voided', 'payment', p.id::text, s.chapter_id, s.account_id, 'dues.audit.paymentVoided', '{}',
    pg_catalog.jsonb_build_object('paymentId', p.id, 'amountCents', p.amount_cents, 'ledger', p.ledger), v_uid, false, p_request_id);
  return internal.dues_payment_json(p.id);
end $$;

create function public.dues_adjust(
  p_person uuid, p_ledger text, p_kind text, p_delta_cents bigint, p_reason_code text, p_note text default null,
  p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  v_person uuid;
  v_user uuid;
  s record;
  v_replay boolean;
  v_id uuid;
begin
  select r.person_id, r.user_id into v_person, v_user from internal.dues_resolve(p_person) r;
  select * into s from internal.dues_subject(v_person, v_user);
  if not found or not (internal.dues_can_read(v_uid, s.chapter_id) or internal.dues_can_record(v_uid, s.chapter_id)) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not internal.dues_can_record_national(v_uid) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p_ledger is null or p_ledger not in ('current', 'legacy') or (p_ledger = 'legacy' and v_person is null)
     or p_kind is null or p_kind not in ('waiver', 'correction', 'write_off', 'refund')
     or p_delta_cents is null or p_delta_cents = 0
     or (p_kind in ('waiver', 'write_off') and p_delta_cents > 0) or (p_kind = 'refund' and p_delta_cents < 0)
     or p_reason_code is null or p_reason_code !~ '^[a-z_]{2,40}$' or pg_catalog.char_length(coalesce(p_note, '')) > 200 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('adjustment', 'invalid'));
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'dues.charge_adjusted');
  if v_replay then
    return (select pg_catalog.jsonb_build_object('id', a.id, 'ledger', a.ledger, 'kind', a.kind, 'deltaCents', a.delta_cents,
                                                 'reasonCode', a.reason_code, 'note', a.note, 'createdAt', internal.iso(a.created_at))
              from public.dues_adjustments a where a.subject_key = coalesce(v_person, v_user) and a.created_by = v_uid
               and a.delta_cents = p_delta_cents order by a.created_at desc limit 1);
  end if;
  insert into public.dues_adjustments (person_id, user_id, ledger, kind, delta_cents, reason_code, note, created_by)
  values (v_person, v_user, p_ledger, p_kind, p_delta_cents, p_reason_code, nullif(pg_catalog.btrim(coalesce(p_note, '')), ''), v_uid)
  returning id into v_id;
  perform internal.audit_append('dues.charge_adjusted', 'dues_charge', v_id::text, s.chapter_id, s.account_id, 'dues.audit.chargeAdjusted', '{}',
    pg_catalog.jsonb_build_object('adjustmentId', v_id, 'kind', p_kind, 'deltaCents', p_delta_cents, 'ledger', p_ledger, 'reasonCode', p_reason_code),
    v_uid, false, p_request_id);
  return (select pg_catalog.jsonb_build_object('id', a.id, 'ledger', a.ledger, 'kind', a.kind, 'deltaCents', a.delta_cents,
                                               'reasonCode', a.reason_code, 'note', a.note, 'createdAt', internal.iso(a.created_at))
            from public.dues_adjustments a where a.id = v_id);
end $$;

create function public.dues_set_rates(
  p_effective_from date, p_monthly_cents bigint, p_quarterly_cents bigint, p_yearly_cents bigint, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  v_replay boolean;
  v_id uuid;
begin
  if not app.can_anywhere('system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p_effective_from is null or p_effective_from <> pg_catalog.date_trunc('month', p_effective_from)::date
     or p_monthly_cents is null or p_monthly_cents < 0 or p_quarterly_cents is null or p_quarterly_cents < 0
     or p_yearly_cents is null or p_yearly_cents < 0 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('rates', 'invalid'));
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'dues.rate_set');
  if v_replay then
    return (select pg_catalog.jsonb_build_object('effectiveFrom', r.effective_from, 'monthlyCents', r.monthly_cents,
                                                 'quarterlyCents', r.quarterly_cents, 'yearlyCents', r.yearly_cents)
              from public.dues_rates r where r.effective_from = p_effective_from);
  end if;
  if exists (select 1 from public.dues_rates r where r.effective_from = p_effective_from) then
    perform internal.raise_conflict('dues.errors.rateExists');
  end if;
  insert into public.dues_rates (effective_from, monthly_cents, quarterly_cents, yearly_cents, created_by)
  values (p_effective_from, p_monthly_cents, p_quarterly_cents, p_yearly_cents, v_uid) returning id into v_id;
  perform internal.audit_append('dues.rate_set', 'dues_setting', v_id::text, null, null, 'dues.audit.rateSet', '{}',
    pg_catalog.jsonb_build_object('rateId', v_id, 'effectiveFrom', p_effective_from, 'monthlyCents', p_monthly_cents,
                                  'quarterlyCents', p_quarterly_cents, 'yearlyCents', p_yearly_cents), v_uid, false, p_request_id);
  return pg_catalog.jsonb_build_object('effectiveFrom', p_effective_from, 'monthlyCents', p_monthly_cents,
                                       'quarterlyCents', p_quarterly_cents, 'yearlyCents', p_yearly_cents);
end $$;

-- Keys: startMonth, generateAheadDays, reminderOffsets, remindersFrom (null clears it), confirmQ18Retention, confirmQ21Receipt.
create function public.dues_set_settings(p_settings jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  v_replay boolean;
  o public.dues_settings%rowtype;
  n public.dues_settings%rowtype;
  v_key text;
  v_fields text[] := '{}';
  v_offsets smallint[];
begin
  if not app.can_anywhere('system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p_settings is null or pg_catalog.jsonb_typeof(p_settings) <> 'object' or p_settings = '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('settings', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p_settings) k loop
    if v_key not in ('startMonth', 'generateAheadDays', 'reminderOffsets', 'remindersFrom', 'confirmQ18Retention', 'confirmQ21Receipt') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'dues.settings_set');
  select * into o from public.dues_settings for update;
  n := o;
  if p_settings ? 'startMonth' then
    n.start_month := internal.try_date(p_settings ->> 'startMonth');
    if n.start_month is null or n.start_month <> pg_catalog.date_trunc('month', n.start_month)::date then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('startMonth', 'invalid'));
    end if;
    if n.start_month <> o.start_month and exists (select 1 from public.dues_charges) then
      perform internal.raise_conflict('dues.errors.startMonthLocked');
    end if;
    v_fields := v_fields || 'startMonth';
  end if;
  if p_settings ? 'generateAheadDays' then
    n.generate_ahead_days := internal.try_int(p_settings ->> 'generateAheadDays');
    if n.generate_ahead_days is null or n.generate_ahead_days not between 0 and 60 then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('generateAheadDays', 'invalid'));
    end if;
    v_fields := v_fields || 'generateAheadDays';
  end if;
  if p_settings ? 'reminderOffsets' then
    if pg_catalog.jsonb_typeof(p_settings -> 'reminderOffsets') <> 'array'
       or pg_catalog.jsonb_array_length(p_settings -> 'reminderOffsets') not between 1 and 8
       or exists (select 1 from pg_catalog.jsonb_array_elements(p_settings -> 'reminderOffsets') e
                   where pg_catalog.jsonb_typeof(e) <> 'number' or e::text !~ '^-?[0-9]{1,3}$') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('reminderOffsets', 'invalid'));
    end if;
    select pg_catalog.array_agg(e::text::smallint order by ord) into v_offsets
      from pg_catalog.jsonb_array_elements(p_settings -> 'reminderOffsets') with ordinality t (e, ord);
    n.reminder_offsets := v_offsets;
    v_fields := v_fields || 'reminderOffsets';
  end if;
  if p_settings ? 'remindersFrom' then
    if p_settings -> 'remindersFrom' = 'null'::jsonb then
      n.reminders_from := null;
    else
      n.reminders_from := internal.try_date(p_settings ->> 'remindersFrom');
      if n.reminders_from is null then
        perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('remindersFrom', 'invalid'));
      end if;
    end if;
    v_fields := v_fields || 'remindersFrom';
  end if;
  if p_settings ? 'confirmQ18Retention' then
    if pg_catalog.jsonb_typeof(p_settings -> 'confirmQ18Retention') <> 'boolean' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('confirmQ18Retention', 'invalid'));
    end if;
    n.confirm_q18_retention := (p_settings ->> 'confirmQ18Retention')::boolean;
    v_fields := v_fields || 'confirmQ18Retention';
  end if;
  if p_settings ? 'confirmQ21Receipt' then
    if pg_catalog.jsonb_typeof(p_settings -> 'confirmQ21Receipt') <> 'boolean' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('confirmQ21Receipt', 'invalid'));
    end if;
    n.confirm_q21_receipt := (p_settings ->> 'confirmQ21Receipt')::boolean;
    v_fields := v_fields || 'confirmQ21Receipt';
  end if;
  if not v_replay then
    update public.dues_settings set start_month = n.start_month, generate_ahead_days = n.generate_ahead_days,
           reminder_offsets = n.reminder_offsets, reminders_from = n.reminders_from,
           confirm_q18_retention = n.confirm_q18_retention, confirm_q21_receipt = n.confirm_q21_receipt,
           updated_by = v_uid, updated_at = internal.now() where id;
    perform internal.audit_append('dues.settings_set', 'dues_setting', 'true', null, null, 'dues.audit.settingsSet', '{}',
      pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields)), v_uid, false, p_request_id);
  end if;
  select * into n from public.dues_settings;
  return pg_catalog.jsonb_build_object('startMonth', n.start_month, 'generateAheadDays', n.generate_ahead_days,
    'reminderOffsets', pg_catalog.to_jsonb(n.reminder_offsets), 'remindersFrom', n.reminders_from,
    'confirmQ18Retention', n.confirm_q18_retention, 'confirmQ21Receipt', n.confirm_q21_receipt);
end $$;

-- The amount of a card payment is computed here, never taken from the client (R6): the outstanding amount of the ledger plus
-- up to 12 months ahead at the current monthly rate, capped at the month of the 21st birthday (Q5).
create function public.dues_checkout_prepare(p_person uuid, p_ledger text, p_ahead_months int default 0, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  v_as_of date := internal.sofia_date();
  v_person uuid;
  v_user uuid;
  s record;
  v_key uuid;
  v_settings public.dues_settings%rowtype;
  v_rate public.dues_rates%rowtype;
  v_last date;
  v_from date;
  v_cap int;
  v_ahead int;
  v_outstanding bigint;
  v_total bigint;
  v_first date;
  v_ref text;
  v_id uuid;
begin
  if p_ledger is null or p_ledger not in ('current', 'legacy') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('ledger', 'invalid'));
  end if;
  if p_ahead_months is null or p_ahead_months not between 0 and 12 or (p_ledger = 'legacy' and p_ahead_months <> 0) then
    perform internal.raise_validation('dues.errors.aheadInvalid', pg_catalog.jsonb_build_object('aheadMonths', 'range'));
  end if;
  select r.person_id, r.user_id into v_person, v_user from internal.dues_resolve(coalesce(p_person, v_uid)) r;
  select * into s from internal.dues_subject(v_person, v_user);
  if not found or not internal.dues_can_pay(v_uid, s.account_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if p_ledger = 'legacy' and v_person is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('ledger', 'noOldDebts'));
  end if;
  if s.dem_id is null then
    perform internal.raise_conflict('dues.errors.noDemId');
  end if;
  v_key := coalesce(v_person, v_user);
  select * into v_settings from public.dues_settings;
  v_outstanding := greatest(0, internal.dues_balance(v_key, p_ledger));
  v_ahead := 0;
  if p_ledger = 'current' and p_ahead_months > 0 then
    v_last := internal.dues_last_month(s.birth_date);
    select coalesce(pg_catalog.max(c.period_end) + 1, greatest(v_settings.start_month, pg_catalog.date_trunc('month', v_as_of)::date))
      into v_from from public.dues_charges c where c.subject_key = v_key and c.state = 'open';
    v_cap := case when not (internal.dues_type_owes(s.stored_type, s.birth_date) and s.status = 'active') then 0
                  when v_last is null then 12
                  else greatest(0, (pg_catalog.date_part('year', v_last)::int - pg_catalog.date_part('year', v_from)::int) * 12
                       + pg_catalog.date_part('month', v_last)::int - pg_catalog.date_part('month', v_from)::int + 1) end;
    v_ahead := least(p_ahead_months, v_cap);
    v_rate := internal.dues_rate_for(greatest(v_as_of, v_settings.start_month));
  end if;
  v_total := v_outstanding + v_ahead * coalesce(v_rate.monthly_cents, 0);
  if v_total <= 0 then
    perform internal.raise_conflict('dues.errors.nothingToPay');
  end if;
  if p_ledger = 'legacy' then
    v_ref := internal.dues_reference(s.dem_id, null);
  else
    select st.period_start into v_first from internal.dues_charge_status(v_as_of) st
     where st.subject_key = v_key and st.outstanding_cents > 0 order by st.due_date, st.period_start limit 1;
    v_ref := internal.dues_reference(s.dem_id, coalesce(v_first, greatest(v_from, pg_catalog.date_trunc('month', v_as_of)::date)));
  end if;
  insert into public.dues_provider_sessions (person_id, user_id, ledger, amount_cents, reference, created_by, expires_at)
  values (v_person, v_user, p_ledger, v_total, v_ref, v_uid, internal.now() + interval '24 hours') returning id into v_id;
  perform internal.audit_append('dues.checkout_started', 'payment', v_id::text, s.chapter_id, s.account_id, 'dues.audit.checkoutStarted', '{}',
    pg_catalog.jsonb_build_object('sessionId', v_id, 'amountCents', v_total, 'ledger', p_ledger, 'aheadMonths', v_ahead), v_uid, false, p_request_id);
  return pg_catalog.jsonb_build_object('sessionId', v_id, 'amountCents', v_total, 'currency', 'EUR', 'reference', v_ref, 'aheadMonths', v_ahead);
end $$;

revoke all on function internal.dues_caller(), internal.dues_next_receipt_number(int),
  internal.dues_apply_payment(uuid, uuid, text, text, bigint, date, text, text, uuid, uuid, uuid, text, text, uuid, uuid),
  internal.dues_payment_json(uuid) from public, anon, authenticated;
revoke all on function public.dues_set_plan(uuid, text, uuid), public.dues_record_payment(uuid, text, text, bigint, date, text, text, boolean, uuid),
  public.dues_void_payment(uuid, text, uuid), public.dues_adjust(uuid, text, text, bigint, text, text, uuid),
  public.dues_set_rates(date, bigint, bigint, bigint, uuid), public.dues_set_settings(jsonb, uuid),
  public.dues_checkout_prepare(uuid, text, int, uuid) from public, anon;
grant execute on function public.dues_set_plan(uuid, text, uuid), public.dues_record_payment(uuid, text, text, bigint, date, text, text, boolean, uuid),
  public.dues_void_payment(uuid, text, uuid), public.dues_adjust(uuid, text, text, bigint, text, text, uuid),
  public.dues_set_rates(date, bigint, bigint, bigint, uuid), public.dues_set_settings(jsonb, uuid),
  public.dues_checkout_prepare(uuid, text, int, uuid) to authenticated;
