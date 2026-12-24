-- JSON builders of the dues band (M2f.1): the exact key sets the pages read (camelCase, no contact data). Shared by the
-- payer and the treasurer RPCs. internal only.

-- The status word of a charge: void, paid, overdue, partial or unpaid (never by colour alone in the pages).
create function internal.dues_charge_state(p_state text, p_amount bigint, p_paid bigint, p_overdue boolean) returns text
language sql immutable set search_path = '' as $$
  select case when p_state = 'void' then 'void'
              when p_amount - p_paid <= 0 then 'paid'
              when p_overdue then 'overdue'
              when p_paid > 0 then 'partial'
              else 'unpaid' end
$$;

-- The latest charges of a subject, newest period first (void ones included, with the status void).
create function internal.dues_charges_json(p_subject uuid, p_dem_id text, p_as_of date, p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(j.item order by j.period_start desc, j.created_at desc), '[]'::jsonb)
  from (
    select c.period_start, c.created_at,
           pg_catalog.jsonb_build_object(
             'id', c.id, 'periodStart', c.period_start, 'periodEnd', c.period_end, 'dueDate', c.due_date, 'cadence', c.cadence,
             'monthsCharged', c.months_charged, 'amountCents', c.amount_cents,
             'paidCents', coalesce(st.paid_cents, 0), 'outstandingCents', coalesce(st.outstanding_cents, 0),
             'status', internal.dues_charge_state(c.state, c.amount_cents, coalesce(st.paid_cents, 0), coalesce(st.is_overdue, false)),
             'reference', internal.dues_reference(p_dem_id, c.period_start)) as item
      from public.dues_charges c
      left join internal.dues_charge_status(p_as_of) st on st.charge_id = c.id
     where c.subject_key = p_subject
     order by c.period_start desc, c.created_at desc
     limit p_limit) j
$$;

create function internal.dues_payments_json(p_subject uuid, p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(j.item order by j.received_on desc, j.created_at desc), '[]'::jsonb)
  from (
    select p.received_on, p.created_at,
           pg_catalog.jsonb_build_object(
             'id', p.id, 'ledger', p.ledger, 'method', p.method, 'amountCents', p.amount_cents, 'receivedOn', p.received_on,
             'reference', p.reference, 'state', p.state, 'note', p.note,
             'receiptNumber', r.number, 'receiptState', r.state) as item
      from public.dues_payments p
      left join public.dues_receipts r on r.payment_id = p.id
     where p.subject_key = p_subject
     order by p.received_on desc, p.created_at desc
     limit p_limit) j
$$;

create function internal.dues_adjustments_json(p_subject uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', a.id, 'ledger', a.ledger, 'kind', a.kind, 'deltaCents', a.delta_cents, 'reasonCode', a.reason_code,
           'note', a.note, 'createdAt', internal.iso(a.created_at)) order by a.created_at desc, a.id), '[]'::jsonb)
    from public.dues_adjustments a where a.subject_key = p_subject
$$;

create function internal.dues_legacy_json(p_subject uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', e.id, 'year', e.year, 'kind', e.kind, 'amountCents', e.amount_cents, 'originalMinor', e.original_minor,
           'originalCurrency', e.original_currency, 'note', e.source_note)
           order by (e.kind <> 'opening'), e.year, e.kind, e.id), '[]'::jsonb)
    from public.dues_legacy_entries e where e.person_id = p_subject
$$;

-- The balances of the current ledger with the arrears, and of the legacy ledger when the person has one. Never summed.
create function internal.dues_balances_json(p_subject uuid, p_as_of date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'current', internal.dues_balance_json(p_subject, 'current')
               || pg_catalog.jsonb_build_object(
                    'arrearsCents', coalesce((select pg_catalog.sum(st.outstanding_cents) from internal.dues_charge_status(p_as_of) st
                                               where st.subject_key = p_subject and st.is_overdue), 0),
                    'overdueCharges', coalesce((select pg_catalog.count(*) from internal.dues_charge_status(p_as_of) st
                                                 where st.subject_key = p_subject and st.is_overdue), 0)::int),
    'legacy', case when exists (select 1 from public.dues_legacy_entries e where e.person_id = p_subject)
                   then internal.dues_balance_json(p_subject, 'legacy') else null end)
$$;

create function internal.dues_provider_state() returns text
language sql stable security definer set search_path = '' as $$
  select case when (select s.value from internal.settings s where s.key = 'payments_provider') = 'ready' then 'ready' else 'disabled' end
$$;

revoke all on function internal.dues_charge_state(text, bigint, bigint, boolean), internal.dues_charges_json(uuid, text, date, int),
  internal.dues_payments_json(uuid, int), internal.dues_adjustments_json(uuid), internal.dues_legacy_json(uuid),
  internal.dues_balances_json(uuid, date), internal.dues_provider_state() from public, anon, authenticated;
