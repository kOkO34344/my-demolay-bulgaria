-- Internal helpers of the dues band (M2f.1): who a ledger subject is, the period and amount rules (R2 to R5), the
-- oldest-first allocation (R6) and the balances, the access checks and the bank references. None has a grant: only
-- the definer RPCs and service functions of this band call them. Every function that depends on the date takes it as
-- an argument (tests never use the real clock); the RPCs pass internal.now() in.

-- A subject: the person a ledger row belongs to, resolved from either key. A registry person with an account takes the
-- type, chapter and status of the account; a self-signup member (no registry record) is its own subject. The stored
-- member type is read, never internal.person_effective_member_type (it flips an active person to senior ON the 21st
-- birthday, and the month of that birthday is still owed).
create function internal.dues_subject(p_person uuid, p_user uuid)
returns table (person_id uuid, user_id uuid, account_id uuid, chapter_id uuid, dem_id text, stored_type text, status text,
               birth_date date, active_from date, name_en text, name_bg text)
language sql stable security definer set search_path = '' as $$
  select p.id, null::uuid, m.user_id, coalesce(m.chapter_id, p.chapter_id), coalesce(p.dem_id, m.dem_id),
         coalesce(m.member_type, p.member_type), internal.person_effective_status(p), internal.person_birth_date(p),
         null::date,
         p.first_name_en || ' ' || p.last_name_en,
         coalesce(p.first_name_bg, p.first_name_en) || ' ' || coalesce(p.last_name_bg, p.last_name_en)
    from public.person_records p
    left join public.members m on m.user_id = p.claimed_user_id
   where p_person is not null and p.id = p_person
  union all
  select null::uuid, m.user_id, m.user_id, m.chapter_id, m.dem_id, m.member_type, m.status,
         (select mp.birth_date from public.member_private mp where mp.user_id = m.user_id),
         pg_catalog.date_trunc('month', coalesce(m.joined_at, m.status_changed_at::date, m.created_at::date))::date,
         m.first_name_en || ' ' || m.last_name_en, m.first_name_bg || ' ' || m.last_name_bg
    from public.members m
   where p_person is null and p_user is not null and m.user_id = p_user
$$;

-- Every ledger subject: every registry person, and every account that has no registry record and is an active or senior member.
create function internal.dues_subjects()
returns table (person_id uuid, user_id uuid)
language sql stable security definer set search_path = '' as $$
  select p.id, null::uuid from public.person_records p
  union all
  select null::uuid, m.user_id from public.members m
   where m.member_type in ('active', 'senior')
     and not exists (select 1 from public.person_records p where p.claimed_user_id = m.user_id)
$$;

-- Any id the app knows (a registry person, the account of a claimed person, or a self-signup account) to the ledger keys.
create function internal.dues_resolve(p_id uuid)
returns table (person_id uuid, user_id uuid)
language sql stable security definer set search_path = '' as $$
  select p.id, null::uuid from public.person_records p where p.id = p_id
  union all
  select p.id, null::uuid from public.person_records p where p.claimed_user_id = p_id and not exists (select 1 from public.person_records q where q.id = p_id)
  union all
  select null::uuid, m.user_id from public.members m
   where m.user_id = p_id and m.member_type in ('active', 'senior', 'advisor')
     and not exists (select 1 from public.person_records q where q.claimed_user_id = m.user_id or q.id = p_id)
  limit 1
$$;

-- R3 rule 3: the first day of the month of the 21st birthday. The age is the one of internal.age_on, so a person born on
-- 29 February turns 21 on 1 March of a common year. Null for an unknown date of birth (nothing ends the dues).
create function internal.dues_last_month(p_dob date) returns date
language sql stable set search_path = '' as $$
  select case when p_dob is null then null else
    pg_catalog.date_trunc('month',
      case when internal.age_on(p_dob, (p_dob + pg_catalog.make_interval(years => app.limit('SENIOR_AGE')))::date) >= app.limit('SENIOR_AGE')
           then (p_dob + pg_catalog.make_interval(years => app.limit('SENIOR_AGE')))::date
           else (p_dob + pg_catalog.make_interval(years => app.limit('SENIOR_AGE')))::date + 1 end)::date
  end
$$;

-- R3 rule 1 for the stored type: active, or senior with a known date of birth (the type changes on the birthday; the
-- month of the birthday is still owed). A senior without a date, an advisor and a parent owe nothing.
create function internal.dues_type_owes(p_type text, p_dob date) returns boolean
language sql immutable set search_path = '' as $$
  select p_type = 'active' or (p_type = 'senior' and p_dob is not null)
$$;

-- The rate row in force on a date (the latest effective on or before it).
create function internal.dues_rate_for(p_on date) returns public.dues_rates
language sql stable security definer set search_path = '' as $$
  select r from public.dues_rates r where r.effective_from <= p_on order by r.effective_from desc limit 1
$$;

-- R4: round_half_up(period_amount * chargeable_months / period_months), integers only.
create function internal.dues_amount(p_period_cents bigint, p_period_months int, p_chargeable int) returns bigint
language sql immutable set search_path = '' as $$
  select (2 * p_period_cents * p_chargeable + p_period_months) / (2 * p_period_months)
$$;

-- Bank references: DM-<DeM ID>-<YYYY-MM> for the first month of a period, DM-<DeM ID>-OLD for the old debts.
create function internal.dues_reference(p_dem_id text, p_month date) returns text
language sql immutable set search_path = '' as $$
  select case when p_dem_id is null then null
              when p_month is null then 'DM-' || p_dem_id || '-OLD'
              else 'DM-' || p_dem_id || '-' || pg_catalog.to_char(p_month, 'YYYY-MM') end
$$;

-- The people who pay for a subject and are told about it: the account of the person and, for as long as the link
-- exists (at any age, owner Q9), the linked parents. A person with no account has nobody.
create function internal.dues_payer_set(p_account uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select case when p_account is null then '{}'::uuid[] else
    pg_catalog.array_cat(array[p_account],
      coalesce((select pg_catalog.array_agg(l.parent_id order by l.parent_id) from public.parent_child_links l
                 where l.child_id = p_account and l.ended_at is null), '{}'::uuid[])) end
$$;

-- Access (the foundation can_for family, never a member type): a payer is the person's own account or a linked parent.
create function internal.dues_can_pay(p_uid uuid, p_account uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_account is not null
     and exists (select 1 from public.members m where m.user_id = p_uid and m.status = 'active')
     and internal.can_for(p_uid, 'payment.pay', pg_catalog.jsonb_build_object('ownerId', p_account), internal.now())
$$;
create function internal.dues_can_read(p_uid uuid, p_chapter uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m where m.user_id = p_uid and m.status = 'active')
     and (internal.can_for(p_uid, 'payment.read.all', '{"chapterId":null,"level":"national"}'::jsonb, internal.now())
          or internal.can_for(p_uid, 'payment.read.chapter', pg_catalog.jsonb_build_object('chapterId', p_chapter), internal.now()))
$$;
create function internal.dues_can_record(p_uid uuid, p_chapter uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m where m.user_id = p_uid and m.status = 'active')
     and internal.can_for(p_uid, 'payment.record', pg_catalog.jsonb_build_object('chapterId', p_chapter), internal.now())
$$;
create function internal.dues_can_record_national(p_uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m where m.user_id = p_uid and m.status = 'active')
     and internal.can_for(p_uid, 'payment.record', '{"chapterId":null,"level":"national"}'::jsonb, internal.now())
$$;
create function internal.dues_reads_all(p_uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m where m.user_id = p_uid and m.status = 'active')
     and internal.can_for(p_uid, 'payment.read.all', '{"chapterId":null,"level":"national"}'::jsonb, internal.now())
$$;

-- R6: the oldest-first allocation. Payments minus adjustments of the current ledger form one pool that pays the open
-- charges in due-date order; what is left over is credit. R7: a charge is overdue from the later of its due date and
-- reminders_from, plus one day; with reminders_from unset nothing is overdue.
create function internal.dues_charge_status(p_as_of date)
returns table (charge_id uuid, subject_key uuid, person_id uuid, user_id uuid, period_start date, period_end date, due_date date,
               cadence text, months_charged smallint, amount_cents bigint, paid_cents bigint, outstanding_cents bigint, is_overdue boolean)
language sql stable security definer set search_path = '' as $$
  with pool as (
    select k.subject_key,
           (coalesce((select pg_catalog.sum(p.amount_cents)::bigint from public.dues_payments p
                      where p.subject_key = k.subject_key and p.ledger = 'current' and p.state = 'valid'), 0)
         - coalesce((select pg_catalog.sum(a.delta_cents)::bigint from public.dues_adjustments a
                      where a.subject_key = k.subject_key and a.ledger = 'current'), 0))::bigint as amount
      from (select distinct c.subject_key from public.dues_charges c where c.state = 'open') k
  ), ordered as (
    select c.*, coalesce(pg_catalog.sum(c.amount_cents) over (partition by c.subject_key order by c.due_date, c.period_start
                           rows between unbounded preceding and 1 preceding), 0)::bigint as cum_before
      from public.dues_charges c where c.state = 'open'
  ), applied as (
    select o.*, least(o.amount_cents, greatest(0, p.amount - o.cum_before)) as paid
      from ordered o join pool p on p.subject_key = o.subject_key
  )
  select a.id, a.subject_key, a.person_id, a.user_id, a.period_start, a.period_end, a.due_date, a.cadence, a.months_charged,
         a.amount_cents, a.paid, a.amount_cents - a.paid,
         (a.amount_cents - a.paid > 0 and s.reminders_from is not null
          and p_as_of >= greatest(a.due_date, s.reminders_from) + 1)
    from applied a cross join public.dues_settings s
$$;

-- The balance of one ledger of one subject: current = open charges - valid payments + adjustments; legacy = opening and
-- charge entries - payment entries - valid payments + adjustments. Positive means owed; negative means credit.
create view internal.dues_balances_v with (security_invoker = true) as
  with keys as (
    select subject_key from public.dues_charges
    union select subject_key from public.dues_payments
    union select subject_key from public.dues_adjustments
    union select person_id from public.dues_legacy_entries
  )
  select k.subject_key, 'current'::text as ledger,
         coalesce((select pg_catalog.sum(c.amount_cents)::bigint from public.dues_charges c where c.subject_key = k.subject_key and c.state = 'open'), 0) as charged_cents,
         coalesce((select pg_catalog.sum(p.amount_cents)::bigint from public.dues_payments p where p.subject_key = k.subject_key and p.ledger = 'current' and p.state = 'valid'), 0) as paid_cents,
         coalesce((select pg_catalog.sum(a.delta_cents)::bigint from public.dues_adjustments a where a.subject_key = k.subject_key and a.ledger = 'current'), 0) as adjusted_cents
    from keys k
  union all
  select k.subject_key, 'legacy'::text,
         coalesce((select pg_catalog.sum(e.amount_cents)::bigint from public.dues_legacy_entries e where e.person_id = k.subject_key and e.kind in ('opening', 'charge')), 0),
         coalesce((select pg_catalog.sum(e.amount_cents)::bigint from public.dues_legacy_entries e where e.person_id = k.subject_key and e.kind = 'payment'), 0)
         + coalesce((select pg_catalog.sum(p.amount_cents)::bigint from public.dues_payments p where p.subject_key = k.subject_key and p.ledger = 'legacy' and p.state = 'valid'), 0),
         coalesce((select pg_catalog.sum(a.delta_cents)::bigint from public.dues_adjustments a where a.subject_key = k.subject_key and a.ledger = 'legacy'), 0)
    from keys k
   where exists (select 1 from public.dues_legacy_entries e where e.person_id = k.subject_key);

create function internal.dues_balance(p_subject uuid, p_ledger text) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select b.charged_cents - b.paid_cents + b.adjusted_cents from internal.dues_balances_v b
                    where b.subject_key = p_subject and b.ledger = p_ledger), 0)
$$;

-- The same, as the parts the pages show.
create function internal.dues_balance_json(p_subject uuid, p_ledger text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'chargedCents', coalesce(b.charged_cents, 0), 'paidCents', coalesce(b.paid_cents, 0),
    'adjustedCents', coalesce(b.adjusted_cents, 0),
    'balanceCents', coalesce(b.charged_cents - b.paid_cents + b.adjusted_cents, 0))
  from (select 1) x left join internal.dues_balances_v b on b.subject_key = p_subject and b.ledger = p_ledger
$$;

-- Q5: how much of a credit lies beyond what the person can still be charged (months from the first uncharged month to
-- the month of the 21st birthday, at the monthly rate of today): the National Treasurer refunds it.
create function internal.dues_credit_over_limit(p_subject uuid, p_dob date, p_as_of date) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  v_credit bigint := - internal.dues_balance(p_subject, 'current');
  v_last date := internal.dues_last_month(p_dob);
  v_from date;
  v_months int;
  v_rate public.dues_rates%rowtype;
begin
  if v_credit <= 0 or v_last is null then
    return 0;
  end if;
  select coalesce(pg_catalog.max(c.period_end) + 1, pg_catalog.date_trunc('month', p_as_of)::date) into v_from
    from public.dues_charges c where c.subject_key = p_subject and c.state = 'open';
  v_months := greatest(0, (pg_catalog.date_part('year', v_last)::int - pg_catalog.date_part('year', v_from)::int) * 12
                                     + pg_catalog.date_part('month', v_last)::int - pg_catalog.date_part('month', v_from)::int + 1);
  v_rate := internal.dues_rate_for(p_as_of);
  return greatest(0, v_credit - v_months * coalesce(v_rate.monthly_cents, 0));
end $$;

-- The payments applied to charges: the periods that a payment of v_amount covers on top of the pool that came before
-- (the oldest-first allocation of R6 at issue time). Returns null, null for a pure credit.
create function internal.dues_payment_periods(p_subject uuid, p_pool_before bigint, p_amount bigint)
returns table (period_from date, period_to date)
language sql stable security definer set search_path = '' as $$
  with ordered as (
    select c.period_start, c.period_end, c.amount_cents,
           coalesce(pg_catalog.sum(c.amount_cents) over (order by c.due_date, c.period_start rows between unbounded preceding and 1 preceding), 0)::bigint as cum_before
      from public.dues_charges c where c.subject_key = p_subject and c.state = 'open'
  )
  select pg_catalog.min(o.period_start), pg_catalog.max(o.period_end)
    from ordered o
   where o.amount_cents > 0
     and least(o.cum_before + o.amount_cents, p_pool_before + p_amount) > greatest(o.cum_before, p_pool_before)
$$;

-- The pool of valid payments minus adjustments of the current ledger (before or without a new payment).
create function internal.dues_pool(p_subject uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select pg_catalog.sum(p.amount_cents)::bigint from public.dues_payments p where p.subject_key = p_subject and p.ledger = 'current' and p.state = 'valid'), 0)
       - coalesce((select pg_catalog.sum(a.delta_cents)::bigint from public.dues_adjustments a where a.subject_key = p_subject and a.ledger = 'current'), 0)
$$;

-- Display and the person reference of a row for the pages (never contact data).
create function internal.dues_subject_json(p_person uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id', coalesce(s.person_id, s.user_id), 'displayName', internal.loc(s.name_en, s.name_bg),
                                       'demId', s.dem_id, 'chapterId', s.chapter_id)
    from internal.dues_subject(p_person, p_user) s
$$;

revoke all on function internal.dues_subject(uuid, uuid), internal.dues_subjects(), internal.dues_resolve(uuid), internal.dues_last_month(date),
  internal.dues_type_owes(text, date), internal.dues_rate_for(date), internal.dues_amount(bigint, int, int),
  internal.dues_reference(text, date), internal.dues_payer_set(uuid), internal.dues_can_pay(uuid, uuid),
  internal.dues_can_read(uuid, uuid), internal.dues_can_record(uuid, uuid), internal.dues_can_record_national(uuid),
  internal.dues_reads_all(uuid), internal.dues_charge_status(date), internal.dues_balance(uuid, text), internal.dues_balance_json(uuid, text),
  internal.dues_credit_over_limit(uuid, date, date), internal.dues_payment_periods(uuid, bigint, bigint), internal.dues_pool(uuid),
  internal.dues_subject_json(uuid, uuid) from public, anon, authenticated;
revoke all on internal.dues_balances_v from public, anon, authenticated;
