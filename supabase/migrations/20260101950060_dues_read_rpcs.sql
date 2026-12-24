-- Read RPCs of the dues band (M2f.1). Every one checks who the caller is before it reads anything and answers PT404 for
-- a person the caller may not see (existence masking). A payer sees the own person and the linked children; a reader
-- (payment.read.all, or payment.read.chapter for the own chapter) sees the people of the scope. Old debts are always a
-- separate object, never added to the current figures.

-- One row per ledger subject with the figures the oversight pages need; as_of is explicit.
create function internal.dues_table(p_as_of date)
returns table (subject_key uuid, person_id uuid, user_id uuid, account_id uuid, chapter_id uuid, dem_id text, stored_type text,
               status text, birth_date date, name_en text, name_bg text, owes boolean, cadence text, current_balance bigint,
               arrears bigint, overdue_charges int, legacy_balance bigint, has_legacy boolean, has_ledger boolean, last_payment_on date)
language sql stable security definer set search_path = '' as $$
  with subj as (
    select coalesce(ss.person_id, ss.user_id) as key, su.*
      from internal.dues_subjects() ss, lateral internal.dues_subject(ss.person_id, ss.user_id) su
  ), st as (
    select c.subject_key, (pg_catalog.sum(c.outstanding_cents) filter (where c.is_overdue))::bigint as arrears,
           (pg_catalog.count(*) filter (where c.is_overdue))::int as overdue_n
      from internal.dues_charge_status(p_as_of) c group by c.subject_key
  )
  select s.key, s.person_id, s.user_id, s.account_id, s.chapter_id, s.dem_id, s.stored_type, s.status, s.birth_date, s.name_en, s.name_bg,
         (internal.dues_type_owes(s.stored_type, s.birth_date) and s.status = 'active'
          and (internal.dues_last_month(s.birth_date) is null
               or internal.dues_last_month(s.birth_date) >= pg_catalog.date_trunc('month', p_as_of)::date)),
         coalesce((select pl.cadence from public.dues_plans pl where pl.subject_key = s.key order by pl.effective_from desc, pl.created_at desc limit 1), 'monthly'),
         internal.dues_balance(s.key, 'current'),
         coalesce(st.arrears, 0), coalesce(st.overdue_n, 0),
         internal.dues_balance(s.key, 'legacy'),
         exists (select 1 from public.dues_legacy_entries e where e.person_id = s.key),
         exists (select 1 from public.dues_charges c where c.subject_key = s.key) or exists (select 1 from public.dues_payments p where p.subject_key = s.key),
         (select pg_catalog.max(p.received_on) from public.dues_payments p where p.subject_key = s.key and p.state = 'valid')
    from subj s left join st on st.subject_key = s.key
$$;

-- The chapters a reader may look at: null means all (payment.read.all), otherwise the chapter ids of payment.read.chapter.
create function internal.dues_scope(p_uid uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if internal.dues_reads_all(p_uid) then
    return null;
  end if;
  return coalesce((select pg_catalog.array_agg(c.id) from public.chapters c
                    where internal.dues_can_read(p_uid, c.id)), '{}'::uuid[]);
end $$;

-- The caller must be a reader of something; returns the scope (null = every chapter).
create function internal.dues_require_reader() returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_scope uuid[];
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_scope := internal.dues_scope(v_uid);
  if v_scope is not null and pg_catalog.cardinality(v_scope) = 0 then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return v_scope;
end $$;

-- The page of a payer: the own person or a linked child.
create function public.dues_my_overview(p_person uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_as_of date := internal.sofia_date();
  v_person uuid;
  v_user uuid;
  s record;
  v_key uuid;
  v_settings public.dues_settings%rowtype;
  v_rate public.dues_rates%rowtype;
  v_plan record;
  v_next record;
  v_last date;
  v_owes boolean;
  v_ahead int;
  v_from date;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  select r.person_id, r.user_id into v_person, v_user from internal.dues_resolve(coalesce(p_person, v_uid)) r;
  if v_person is null and v_user is null then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select * into s from internal.dues_subject(v_person, v_user);
  if not found or not internal.dues_can_pay(v_uid, s.account_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  v_key := coalesce(v_person, v_user);
  select * into v_settings from public.dues_settings;
  v_rate := internal.dues_rate_for(greatest(v_as_of, v_settings.start_month));
  select pl.cadence, pl.effective_from into v_plan from public.dues_plans pl
   where pl.subject_key = v_key order by pl.effective_from desc, pl.created_at desc limit 1;
  select st.charge_id, st.period_start, st.due_date, st.amount_cents, st.outstanding_cents into v_next
    from internal.dues_charge_status(v_as_of) st
   where st.subject_key = v_key and st.outstanding_cents > 0 order by st.due_date, st.period_start limit 1;
  v_last := internal.dues_last_month(s.birth_date);
  v_owes := internal.dues_type_owes(s.stored_type, s.birth_date) and s.status = 'active'
            and (v_last is null or v_last >= pg_catalog.date_trunc('month', v_as_of)::date);
  -- Q5: months that may still be paid ahead, from the first month with no charge to the month of the 21st birthday, at most 12
  select coalesce(pg_catalog.max(c.period_end) + 1, greatest(v_settings.start_month, pg_catalog.date_trunc('month', v_as_of)::date))
    into v_from from public.dues_charges c where c.subject_key = v_key and c.state = 'open';
  v_ahead := case when not v_owes then 0
                  when v_last is null then 12
                  else least(12, greatest(0,
                         (pg_catalog.date_part('year', v_last)::int - pg_catalog.date_part('year', v_from)::int) * 12
                         + pg_catalog.date_part('month', v_last)::int - pg_catalog.date_part('month', v_from)::int + 1)) end;
  return pg_catalog.jsonb_build_object(
    'subject', internal.dues_subject_json(v_person, v_user),
    'owesDues', v_owes,
    'payerIs', case when s.account_id = v_uid then 'self' else 'parent' end,
    'demIdMissing', s.dem_id is null,
    'settings', pg_catalog.jsonb_build_object('startMonth', v_settings.start_month, 'remindersFrom', v_settings.reminders_from),
    'rates', case when v_rate.id is null then null else pg_catalog.jsonb_build_object(
               'effectiveFrom', v_rate.effective_from, 'monthlyCents', v_rate.monthly_cents,
               'quarterlyCents', v_rate.quarterly_cents, 'yearlyCents', v_rate.yearly_cents) end,
    'plan', case when v_plan.cadence is null then null
                 else pg_catalog.jsonb_build_object('cadence', v_plan.cadence, 'effectiveFrom', v_plan.effective_from) end,
    'paymentProvider', internal.dues_provider_state(),
    'balances', internal.dues_balances_json(v_key, v_as_of),
    'nextCharge', case when v_next.charge_id is null then null else pg_catalog.jsonb_build_object(
                    'id', v_next.charge_id, 'periodStart', v_next.period_start, 'dueDate', v_next.due_date,
                    'amountCents', v_next.amount_cents, 'outstandingCents', v_next.outstanding_cents,
                    'reference', internal.dues_reference(s.dem_id, v_next.period_start)) end,
    'oldReference', case when exists (select 1 from public.dues_legacy_entries e where e.person_id = v_key)
                         then internal.dues_reference(s.dem_id, null) else null end,
    'charges', internal.dues_charges_json(v_key, s.dem_id, v_as_of, 24),
    'payments', internal.dues_payments_json(v_key, 24),
    'legacyEntries', case when exists (select 1 from public.dues_legacy_entries e where e.person_id = v_key)
                          then internal.dues_legacy_json(v_key) else '[]'::jsonb end,
    'adjustments', internal.dues_adjustments_json(v_key),
    'aheadMaxMonths', v_ahead,
    'creditOverLimitCents', internal.dues_credit_over_limit(v_key, s.birth_date, v_as_of));
end $$;

-- Overview for treasurers: totals for the months from p_from to p_to, counts, by chapter, and the old debts apart.
create function public.dues_overview(p_chapter uuid default null, p_from date default null, p_to date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_scope uuid[] := internal.dues_require_reader();
  v_as_of date := internal.sofia_date();
  v_from date := coalesce(p_from, pg_catalog.date_trunc('year', internal.sofia_date())::date);
  v_to date := coalesce(p_to, internal.sofia_date());
  v_settings public.dues_settings%rowtype;
  v_out jsonb;
begin
  if p_chapter is not null and v_scope is not null and not (p_chapter = any (v_scope)) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_to < v_from then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('to', 'beforeFrom'));
  end if;
  select * into v_settings from public.dues_settings;
  with t as (
    select * from internal.dues_table(v_as_of) d
     where (v_scope is null or d.chapter_id = any (v_scope)) and (p_chapter is null or d.chapter_id = p_chapter)
  ), chg as (
    select st.subject_key, c.due_date, c.amount_cents, st.outstanding_cents, st.is_overdue
      from internal.dues_charge_status(v_as_of) st join public.dues_charges c on c.id = st.charge_id
     where c.due_date between v_from and v_to and st.subject_key in (select t.subject_key from t)
  ), pay as (
    select p.subject_key, p.amount_cents from public.dues_payments p
     where p.ledger = 'current' and p.state = 'valid' and p.received_on between v_from and v_to
       and p.subject_key in (select t.subject_key from t)
  ), per_chapter as (
    select t.chapter_id,
           coalesce((select pg_catalog.sum(c.amount_cents) from chg c where c.subject_key in (select t2.subject_key from t t2 where t2.chapter_id = t.chapter_id)), 0) as charged,
           coalesce((select pg_catalog.sum(p.amount_cents) from pay p where p.subject_key in (select t2.subject_key from t t2 where t2.chapter_id = t.chapter_id)), 0) as collected,
           coalesce((select pg_catalog.sum(c.outstanding_cents) from chg c where c.subject_key in (select t2.subject_key from t t2 where t2.chapter_id = t.chapter_id)), 0) as to_collect,
           coalesce((select pg_catalog.sum(c.outstanding_cents) from chg c where c.is_overdue and c.subject_key in (select t2.subject_key from t t2 where t2.chapter_id = t.chapter_id)), 0) as arrears,
           (pg_catalog.count(*) filter (where t.owes and t.arrears = 0 and t.current_balance <= 0))::int as paid_up,
           (pg_catalog.count(*) filter (where t.owes and t.arrears > 0))::int as in_arrears,
           (pg_catalog.count(*) filter (where t.owes and t.account_id is null))::int as no_account,
           (pg_catalog.count(*) filter (where t.owes and t.birth_date is null))::int as birth_missing,
           (pg_catalog.count(*) filter (where t.owes and t.dem_id is null))::int as no_dem_id
      from t group by t.chapter_id
  )
  select pg_catalog.jsonb_build_object(
    'from', v_from, 'to', v_to, 'asOf', v_as_of, 'startMonth', v_settings.start_month, 'remindersFrom', v_settings.reminders_from,
    'chargedCents', coalesce((select pg_catalog.sum(c.amount_cents) from chg c), 0),
    'collectedCents', coalesce((select pg_catalog.sum(p.amount_cents) from pay p), 0),
    'toCollectCents', coalesce((select pg_catalog.sum(c.outstanding_cents) from chg c), 0),
    'arrearsCents', coalesce((select pg_catalog.sum(c.outstanding_cents) from chg c where c.is_overdue), 0),
    'counts', pg_catalog.jsonb_build_object(
       'paidUp', coalesce((select pg_catalog.sum(x.paid_up) from per_chapter x), 0)::int,
       'inArrears', coalesce((select pg_catalog.sum(x.in_arrears) from per_chapter x), 0)::int,
       'noAccount', coalesce((select pg_catalog.sum(x.no_account) from per_chapter x), 0)::int,
       'birthDateMissing', coalesce((select pg_catalog.sum(x.birth_missing) from per_chapter x), 0)::int,
       'noDemId', coalesce((select pg_catalog.sum(x.no_dem_id) from per_chapter x), 0)::int),
    'byChapter', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', x.chapter_id, 'name', internal.loc(ch.name_en, ch.name_bg),
          'chargedCents', x.charged, 'collectedCents', x.collected, 'toCollectCents', x.to_collect, 'arrearsCents', x.arrears,
          'paidUp', x.paid_up, 'inArrears', x.in_arrears, 'noAccount', x.no_account,
          'birthDateMissing', x.birth_missing, 'noDemId', x.no_dem_id) order by ch.name_en)
        from per_chapter x join public.chapters ch on ch.id = x.chapter_id where ch.kind = 'chapter'), '[]'::jsonb),
    'legacy', pg_catalog.jsonb_build_object(
       'people', (select pg_catalog.count(*) from t where t.has_legacy)::int,
       'chargedCents', coalesce((select pg_catalog.sum(b.charged_cents) from internal.dues_balances_v b where b.ledger = 'legacy' and b.subject_key in (select t.subject_key from t)), 0),
       'paidCents', coalesce((select pg_catalog.sum(b.paid_cents) from internal.dues_balances_v b where b.ledger = 'legacy' and b.subject_key in (select t.subject_key from t)), 0),
       'balanceCents', coalesce((select pg_catalog.sum(b.charged_cents - b.paid_cents + b.adjusted_cents) from internal.dues_balances_v b
                                  where b.ledger = 'legacy' and b.subject_key in (select t.subject_key from t)), 0)))
  into v_out;
  -- the settings page (read only for readers, editable for the sysadmin) and the rate history
  v_out := v_out || pg_catalog.jsonb_build_object(
    'settings', pg_catalog.jsonb_build_object('startMonth', v_settings.start_month, 'generateAheadDays', v_settings.generate_ahead_days,
      'reminderOffsets', pg_catalog.to_jsonb(v_settings.reminder_offsets), 'remindersFrom', v_settings.reminders_from,
      'confirmQ18Retention', v_settings.confirm_q18_retention, 'confirmQ21Receipt', v_settings.confirm_q21_receipt),
    'rates', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('effectiveFrom', r.effective_from,
        'monthlyCents', r.monthly_cents, 'quarterlyCents', r.quarterly_cents, 'yearlyCents', r.yearly_cents) order by r.effective_from)
        from public.dues_rates r), '[]'::jsonb));
  return v_out;
end $$;

-- The people of the scope with their figures. Filters: chapterId, state, q (a DeM ID or a part of a name).
create function public.dues_members(p_filter jsonb default '{}', p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_scope uuid[] := internal.dues_require_reader();
  v_as_of date := internal.sofia_date();
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), app.limit('DUES_PAGE_MAX'));
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_chapter uuid := internal.try_uuid(p_filter ->> 'chapterId');
  v_state text := p_filter ->> 'state';
  v_q text := pg_catalog.btrim(coalesce(p_filter ->> 'q', ''));
  v_pattern text;
  v_total int;
  v_items jsonb;
begin
  if p_filter is null or pg_catalog.jsonb_typeof(p_filter) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('filter', 'object'));
  end if;
  if v_state is not null and v_state not in ('paid_up', 'arrears', 'credit', 'no_account', 'birth_date_missing', 'no_dem_id', 'owes') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('state', 'invalid'));
  end if;
  if p_filter ? 'chapterId' and v_chapter is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('chapterId', 'invalid'));
  end if;
  if v_chapter is not null and v_scope is not null and not (v_chapter = any (v_scope)) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  v_pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return (
    with t as (
      select d.*, ch.name_en as chapter_en, ch.name_bg as chapter_bg
        from internal.dues_table(v_as_of) d join public.chapters ch on ch.id = d.chapter_id
       where (v_scope is null or d.chapter_id = any (v_scope)) and (v_chapter is null or d.chapter_id = v_chapter)
         and (d.owes or d.has_ledger or d.has_legacy)
         and (v_q = '' or pg_catalog.lower(coalesce(d.dem_id, '')) = pg_catalog.lower(v_q)
              or pg_catalog.lower(d.name_en) like v_pattern or pg_catalog.lower(d.name_bg) like v_pattern)
         and (v_state is null
              or (v_state = 'paid_up' and d.owes and d.arrears = 0 and d.current_balance <= 0)
              or (v_state = 'arrears' and d.arrears > 0)
              or (v_state = 'credit' and d.current_balance < 0)
              or (v_state = 'no_account' and d.owes and d.account_id is null)
              or (v_state = 'birth_date_missing' and d.owes and d.birth_date is null)
              or (v_state = 'no_dem_id' and d.owes and d.dem_id is null)
              or (v_state = 'owes' and d.owes))
    ), page as (
      select * from t order by t.chapter_en, t.name_en, t.subject_key limit v_limit offset v_offset
    )
    select pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from t)::int,
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', x.subject_key, 'displayName', internal.loc(x.name_en, x.name_bg), 'demId', x.dem_id,
          'chapterId', x.chapter_id, 'chapterName', internal.loc(x.chapter_en, x.chapter_bg),
          'cadence', x.cadence, 'balanceCents', x.current_balance, 'arrearsCents', x.arrears,
          'legacyBalanceCents', case when x.has_legacy then x.legacy_balance else null end,
          'lastPaymentOn', x.last_payment_on, 'accountState', case when x.account_id is null then 'none' else 'account' end,
          'owesDues', x.owes, 'birthDateMissing', x.birth_date is null, 'demIdMissing', x.dem_id is null)
          order by x.chapter_en, x.name_en, x.subject_key) from page x), '[]'::jsonb)));
end $$;

-- One person's ledger for the treasurer's drawer.
create function public.dues_person_ledger(p_person uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_scope uuid[] := internal.dues_require_reader();
  v_as_of date := internal.sofia_date();
  v_person uuid;
  v_user uuid;
  s record;
  v_key uuid;
  v_plan record;
begin
  select r.person_id, r.user_id into v_person, v_user from internal.dues_resolve(p_person) r;
  if v_person is null and v_user is null then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select * into s from internal.dues_subject(v_person, v_user);
  if not found or (v_scope is not null and not (s.chapter_id = any (v_scope))) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  v_key := coalesce(v_person, v_user);
  select pl.cadence, pl.effective_from into v_plan from public.dues_plans pl
   where pl.subject_key = v_key order by pl.effective_from desc, pl.created_at desc limit 1;
  return pg_catalog.jsonb_build_object(
    'subject', internal.dues_subject_json(v_person, v_user),
    'owesDues', internal.dues_type_owes(s.stored_type, s.birth_date) and s.status = 'active',
    'accountState', case when s.account_id is null then 'none' else 'account' end,
    'birthDateMissing', s.birth_date is null, 'demIdMissing', s.dem_id is null,
    'plan', case when v_plan.cadence is null then null
                 else pg_catalog.jsonb_build_object('cadence', v_plan.cadence, 'effectiveFrom', v_plan.effective_from) end,
    'balances', internal.dues_balances_json(v_key, v_as_of),
    'charges', internal.dues_charges_json(v_key, s.dem_id, v_as_of, 200),
    'payments', internal.dues_payments_json(v_key, 200),
    'adjustments', internal.dues_adjustments_json(v_key),
    'legacyEntries', internal.dues_legacy_json(v_key),
    'oldReference', internal.dues_reference(s.dem_id, null),
    'creditOverLimitCents', internal.dues_credit_over_limit(v_key, s.birth_date, v_as_of),
    'canRecord', internal.dues_can_record(auth.uid(), s.chapter_id),
    'canAdjust', internal.dues_can_record_national(auth.uid()));
end $$;

-- balances or payments of the scope, at most 5000 rows, audited; the browser builds the CSV.
create function public.dues_export(p_kind text, p_filter jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_scope uuid[] := internal.dues_require_reader();
  v_as_of date := internal.sofia_date();
  v_chapter uuid := internal.try_uuid(p_filter ->> 'chapterId');
  v_from date := internal.try_date(p_filter ->> 'from');
  v_to date := internal.try_date(p_filter ->> 'to');
  v_rows jsonb;
  v_n int;
begin
  if p_kind not in ('balances', 'payments') or p_filter is null or pg_catalog.jsonb_typeof(p_filter) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('kind', 'invalid'));
  end if;
  if v_chapter is not null and v_scope is not null and not (v_chapter = any (v_scope)) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if p_kind = 'balances' then
    select coalesce(pg_catalog.jsonb_agg(r.item), '[]'::jsonb), pg_catalog.count(*) into v_rows, v_n from (
      select pg_catalog.jsonb_build_object(
               'demId', d.dem_id, 'name', d.name_en, 'chapter', ch.name_en, 'cadence', d.cadence,
               'balanceCents', d.current_balance, 'arrearsCents', d.arrears,
               'legacyBalanceCents', case when d.has_legacy then d.legacy_balance else null end,
               'lastPaymentOn', d.last_payment_on) as item
        from internal.dues_table(v_as_of) d join public.chapters ch on ch.id = d.chapter_id
       where (v_scope is null or d.chapter_id = any (v_scope)) and (v_chapter is null or d.chapter_id = v_chapter)
         and (d.owes or d.has_ledger or d.has_legacy)
       order by ch.name_en, d.name_en, d.subject_key limit 5000) r;
  else
    select coalesce(pg_catalog.jsonb_agg(r.item), '[]'::jsonb), pg_catalog.count(*) into v_rows, v_n from (
      select pg_catalog.jsonb_build_object(
               'receivedOn', p.received_on, 'demId', d.dem_id, 'name', d.name_en, 'chapter', ch.name_en, 'method', p.method,
               'ledger', p.ledger, 'amountCents', p.amount_cents, 'reference', p.reference, 'state', p.state,
               'receiptNumber', rc.number) as item
        from public.dues_payments p
        join lateral internal.dues_subject(p.person_id, p.user_id) d on true
        join public.chapters ch on ch.id = d.chapter_id
        left join public.dues_receipts rc on rc.payment_id = p.id
       where (v_scope is null or d.chapter_id = any (v_scope)) and (v_chapter is null or d.chapter_id = v_chapter)
         and (v_from is null or p.received_on >= v_from) and (v_to is null or p.received_on <= v_to)
       order by p.received_on desc, p.created_at desc limit 5000) r;
  end if;
  perform internal.audit_append('dues.exported', 'payment', 'export:' || p_kind, v_chapter, null, 'dues.audit.exported', '{}',
    pg_catalog.jsonb_build_object('kind', p_kind, 'rows', v_n, 'chapterId', v_chapter), v_uid);
  return pg_catalog.jsonb_build_object('kind', p_kind, 'rows', v_rows);
end $$;

-- One numbered receipt. The payer set of the payment's person, or a reader or recorder in scope; everyone else gets PT404.
create function public.dues_receipt_get(p_payment uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p public.dues_payments%rowtype;
  r public.dues_receipts%rowtype;
  s record;
  v_ok boolean := false;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  select * into p from public.dues_payments x where x.id = p_payment;
  if found then
    select * into s from internal.dues_subject(p.person_id, p.user_id);
    select * into r from public.dues_receipts x where x.payment_id = p.id;
    v_ok := internal.dues_can_pay(v_uid, s.account_id) or internal.dues_can_read(v_uid, s.chapter_id)
            or internal.dues_can_record(v_uid, s.chapter_id);
  end if;
  if not v_ok then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return pg_catalog.jsonb_build_object(
    'paymentId', p.id, 'number', r.number, 'state', r.state, 'issuedAt', internal.iso(r.issued_at),
    'cancelledAt', case when r.cancelled_at is null then null else internal.iso(r.cancelled_at) end,
    'amountCents', p.amount_cents, 'currency', 'EUR', 'method', p.method, 'ledger', p.ledger, 'purpose', r.purpose,
    'periodFrom', r.period_from, 'periodTo', r.period_to, 'reference', p.reference, 'receivedOn', p.received_on,
    'payer', pg_catalog.jsonb_build_object('displayName', internal.loc(s.name_en, s.name_bg), 'demId', s.dem_id),
    'chapterName', (select internal.loc(c.name_en, c.name_bg) from public.chapters c where c.id = s.chapter_id));
end $$;

revoke all on function internal.dues_table(date), internal.dues_scope(uuid), internal.dues_require_reader() from public, anon, authenticated;
revoke all on function public.dues_my_overview(uuid), public.dues_overview(uuid, date, date), public.dues_members(jsonb, int, int),
  public.dues_person_ledger(uuid), public.dues_export(text, jsonb), public.dues_receipt_get(uuid) from public, anon;
grant execute on function public.dues_my_overview(uuid), public.dues_overview(uuid, date, date), public.dues_members(jsonb, int, int),
  public.dues_person_ledger(uuid), public.dues_export(text, jsonb), public.dues_receipt_get(uuid) to authenticated;
