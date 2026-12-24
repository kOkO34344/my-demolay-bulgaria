-- The daily dues job (M2f.1): charge generation (R2 to R5), the voids that R3 now forbids, the reminders of R8 and the
-- monthly notice to the sysadmins about the two open confirmations (Q18 and Q21). Idempotent: unique keys and one dues_runs
-- row per day; a second run for the same date creates and sends nothing. Every function takes the date as an argument.

-- One subject: void what R3 forbids, then generate what is due. Returns what it did.
create function internal.dues_process_subject(p_person uuid, p_user uuid, p_as_of date, p_run uuid, p_start date, p_ahead int,
                                              out o_created int, out o_voided int, out o_no_dem boolean)
language plpgsql security definer set search_path = '' as $$
declare
  s record;
  v_key uuid := coalesce(p_person, p_user);
  v_last date;
  v_ok boolean;
  v_first date;
  v_cursor date;
  v_horizon date := p_as_of + p_ahead;
  c public.dues_charges%rowtype;
  v_allowed int;
  v_cad text;
  v_pm int;
  v_cm int;
  v_period bigint;
  r public.dues_rates%rowtype;
begin
  o_created := 0;
  o_voided := 0;
  o_no_dem := false;
  select * into s from internal.dues_subject(p_person, p_user);
  if not found then
    return;
  end if;
  v_last := internal.dues_last_month(s.birth_date);
  v_ok := internal.dues_type_owes(s.stored_type, s.birth_date);

  -- Voids. A date of birth that arrives late, or a member who stops being chargeable, ends the dues: the charges beyond the
  -- month of the 21st birthday go (a straddling quarter or year is voided and charged again, pro rata); future charges of a
  -- person who is no longer an active member go. A charge that is already due stays, whatever the status (R3 rule 1).
  for c in select * from public.dues_charges x where x.subject_key = v_key and x.state = 'open' order by x.period_start for update loop
    if v_last is not null then
      v_allowed := (pg_catalog.date_part('year', v_last)::int - pg_catalog.date_part('year', c.period_start)::int) * 12
                   + pg_catalog.date_part('month', v_last)::int - pg_catalog.date_part('month', c.period_start)::int + 1;
    else
      v_allowed := 12;
    end if;
    if v_allowed < c.months_charged then
      update public.dues_charges set state = 'void', void_reason = 'age_out', last_run_id = p_run where id = c.id;
      o_voided := o_voided + 1;
    elsif (not v_ok or s.status = 'expelled') and c.due_date > p_as_of then
      update public.dues_charges set state = 'void', void_reason = 'not_active', last_run_id = p_run where id = c.id;
      o_voided := o_voided + 1;
    end if;
  end loop;

  if not v_ok or s.status <> 'active' then
    return;
  end if;
  if s.dem_id is null then
    -- R3 rule 4: no DeM ID, no charge; it is charged from the first month once the ID is set
    o_no_dem := v_last is null or v_last >= p_start;
    return;
  end if;

  v_first := greatest(p_start, coalesce(s.active_from, p_start));
  select coalesce(pg_catalog.max(x.period_end) + 1, v_first) into v_cursor
    from public.dues_charges x where x.subject_key = v_key and x.state = 'open';
  while v_cursor <= v_horizon and (v_last is null or v_cursor <= v_last) loop
    -- R5: the plan in force at this month; a quarterly or yearly plan is charged monthly (bridge months) until the boundary
    select pl.cadence into v_cad from public.dues_plans pl
     where pl.subject_key = v_key and pl.effective_from <= v_cursor order by pl.effective_from desc, pl.created_at desc limit 1;
    v_cad := coalesce(v_cad, 'monthly');
    if v_cad = 'quarterly' and pg_catalog.date_part('month', v_cursor)::int in (1, 4, 7, 10) then
      v_pm := 3;
    elsif v_cad = 'yearly' and pg_catalog.date_part('month', v_cursor)::int = 1 then
      v_pm := 12;
    else
      v_pm := 1;
      v_cad := 'monthly';
    end if;
    -- R4: the months of the period that are still chargeable
    if v_last is null then
      v_cm := v_pm;
    else
      v_cm := least(v_pm, (pg_catalog.date_part('year', v_last)::int - pg_catalog.date_part('year', v_cursor)::int) * 12
                                     + pg_catalog.date_part('month', v_last)::int - pg_catalog.date_part('month', v_cursor)::int + 1);
    end if;
    r := internal.dues_rate_for(v_cursor);
    exit when r.id is null;
    v_period := case v_cad when 'yearly' then r.yearly_cents when 'quarterly' then r.quarterly_cents else r.monthly_cents end;
    insert into public.dues_charges (person_id, user_id, cadence, period_start, period_end, due_date, months_charged, rate_id,
                                     amount_cents, run_id, last_run_id)
    values (p_person, p_user, v_cad, v_cursor, (v_cursor + pg_catalog.make_interval(months => v_pm))::date - 1, v_cursor, v_cm, r.id,
            internal.dues_amount(v_period, v_pm, v_cm), p_run, p_run);
    o_created := o_created + 1;
    v_cursor := (v_cursor + pg_catalog.make_interval(months => v_pm))::date;
  end loop;
end $$;

-- The run: every subject, the reminders and the monthly notice. p_remind = false builds charges only (the seed).
create function internal.dues_run_daily(p_as_of date, p_remind boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.dues_settings%rowtype;
  v_run public.dues_runs%rowtype;
  v_new boolean := false;
  x record;
  v_res record;
  v_created int := 0;
  v_voided int := 0;
  v_no_dem int := 0;
  v_reminders int := 0;
  v_no_account int := 0;
  ch record;
  v_stage int;
  v_top int;
  v_acct uuid;
  v_dem text;
  v_recipients uuid[];
  v_sent int;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dues_run_daily'));
  select * into s from public.dues_settings;
  select * into v_run from public.dues_runs where run_date = p_as_of for update;
  if not found then
    insert into public.dues_runs (run_date) values (p_as_of) returning * into v_run;
    v_new := true;
  end if;

  for x in select * from internal.dues_subjects() loop
    select * into v_res from internal.dues_process_subject(x.person_id, x.user_id, p_as_of, v_run.id, s.start_month, s.generate_ahead_days);
    v_created := v_created + v_res.o_created;
    v_voided := v_voided + v_res.o_voided;
    if v_res.o_no_dem then
      v_no_dem := v_no_dem + 1;
    end if;
  end loop;

  -- R8: the reminders, only from reminders_from on. Stages that fell due while the job was off are recorded as sent
  -- together with the latest one, so a person gets one message, not a flood.
  if p_remind and s.reminders_from is not null and p_as_of >= s.reminders_from then
    for ch in select * from internal.dues_charge_status(p_as_of) cs where cs.outstanding_cents > 0 order by cs.due_date, cs.charge_id loop
      v_top := null;
      for v_stage in 1 .. pg_catalog.cardinality(s.reminder_offsets) loop
        if greatest(ch.due_date + s.reminder_offsets[v_stage], s.reminders_from) <= p_as_of
           and not exists (select 1 from public.dues_reminders d where d.charge_id = ch.charge_id and d.stage = v_stage) then
          insert into public.dues_reminders (charge_id, stage) values (ch.charge_id, v_stage);
          v_top := v_stage;
        end if;
      end loop;
      if v_top is not null then
        select su.account_id, su.dem_id into v_acct, v_dem from internal.dues_subject(ch.person_id, ch.user_id) su;
        v_recipients := internal.dues_payer_set(v_acct);
        if pg_catalog.cardinality(v_recipients) = 0 then
          v_no_account := v_no_account + 1;
        else
          v_sent := internal.notify_users(v_recipients, 'account', 'dues.notifications.reminder',
            pg_catalog.jsonb_build_object('stage', v_top, 'amountCents', ch.outstanding_cents, 'periodStart', ch.period_start,
                                          'dueDate', ch.due_date, 'reference', internal.dues_reference(v_dem, ch.period_start)),
            pg_catalog.jsonb_build_object('to', '/dues', 'entityType', 'dues_charge', 'entityId', ch.charge_id::text),
            null, 'dues:' || ch.charge_id::text || ':' || v_top::text);
          v_reminders := v_reminders + v_sent;
        end if;
      end if;
    end loop;
  end if;

  -- Until a sysadmin records counsel's answer (Q18) and the accountant's (Q21), every sysadmin is reminded on the 1st.
  if p_remind and pg_catalog.date_part('day', p_as_of)::int = 1 and not (s.confirm_q18_retention and s.confirm_q21_receipt) then
    perform internal.notify_users(internal.audience_with_permission('system.manage', null), 'account', 'dues.notifications.pendingConfirmation',
      pg_catalog.jsonb_build_object('q18', not s.confirm_q18_retention, 'q21', not s.confirm_q21_receipt),
      pg_catalog.jsonb_build_object('to', '/treasury?tab=settings'), null,
      'dues:pending-confirmation:' || pg_catalog.to_char(p_as_of, 'YYYY-MM'));
  end if;

  if v_new or v_created > 0 or v_voided > 0 or v_reminders > 0 or v_no_account > 0 or v_no_dem > 0 then
    update public.dues_runs set charges_created = charges_created + v_created, charges_voided = charges_voided + v_voided,
           reminders_sent = reminders_sent + v_reminders, skipped_no_account = skipped_no_account + v_no_account,
           skipped_no_dem_id = greatest(skipped_no_dem_id, v_no_dem)
     where id = v_run.id;
    perform internal.audit_append('dues.run_completed', 'dues_charge', v_run.id::text, null, null, 'dues.audit.runCompleted', '{}',
      pg_catalog.jsonb_build_object('runDate', p_as_of, 'created', v_created, 'voided', v_voided, 'reminders', v_reminders,
                                    'skippedNoAccount', v_no_account, 'skippedNoDemId', v_no_dem), null, true);
  end if;
  return pg_catalog.jsonb_build_object('runDate', p_as_of, 'created', v_created, 'voided', v_voided, 'reminders', v_reminders,
                                       'skippedNoAccount', v_no_account, 'skippedNoDemId', v_no_dem);
end $$;

create function public.service_dues_run_daily(p_as_of date default null) returns jsonb
language sql security definer set search_path = '' as $$
  select internal.dues_run_daily(coalesce(p_as_of, (internal.now() at time zone 'UTC')::date))
$$;

revoke all on function internal.dues_process_subject(uuid, uuid, date, uuid, date, int), internal.dues_run_daily(date, boolean)
  from public, anon, authenticated;
revoke all on function public.service_dues_run_daily(date) from public, anon, authenticated;
grant execute on function public.service_dues_run_daily(date) to service_role;
