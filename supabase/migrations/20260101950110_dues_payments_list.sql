-- The payments journal of the treasury (owner decision 2026-12-24: treasurers get a payments journal). Every payment of
-- the people in the reader's scope (payment.read.all: every chapter; payment.read.chapter: the own chapter), newest first,
-- both ledgers apart by their `ledger` field and never summed across them. Filters: from and to (date received), chapterId,
-- method, state (valid, void), ledger. A plain read like dues_members: the scope check of internal.dues_require_reader, no
-- audit row (the CSV export of the same rows is audited, dues_export). No note and no void reason (free text stays in the
-- person's ledger). `validCents` sums the valid payments of the filter, one figure per ledger.
create function public.dues_payments_list(p_filter jsonb default '{}', p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_scope uuid[] := internal.dues_require_reader();
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), app.limit('DUES_PAGE_MAX'));
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_chapter uuid;
  v_from date;
  v_to date;
  v_method text;
  v_state text;
  v_ledger text;
  v_key text;
begin
  if p_filter is null or pg_catalog.jsonb_typeof(p_filter) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('filter', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p_filter) k loop
    if v_key not in ('chapterId', 'from', 'to', 'method', 'state', 'ledger') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'unknown'));
    end if;
  end loop;
  v_chapter := internal.try_uuid(p_filter ->> 'chapterId');
  if p_filter ? 'chapterId' and v_chapter is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('chapterId', 'invalid'));
  end if;
  v_from := internal.try_date(p_filter ->> 'from');
  if p_filter ? 'from' and v_from is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('from', 'invalid'));
  end if;
  v_to := internal.try_date(p_filter ->> 'to');
  if p_filter ? 'to' and v_to is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('to', 'invalid'));
  end if;
  if v_from is not null and v_to is not null and v_to < v_from then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('to', 'beforeFrom'));
  end if;
  v_method := p_filter ->> 'method';
  if v_method is not null and v_method not in ('bank_transfer', 'cash', 'stripe') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('method', 'invalid'));
  end if;
  v_state := p_filter ->> 'state';
  if v_state is not null and v_state not in ('valid', 'void') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('state', 'invalid'));
  end if;
  v_ledger := p_filter ->> 'ledger';
  if v_ledger is not null and v_ledger not in ('current', 'legacy') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('ledger', 'invalid'));
  end if;
  if v_chapter is not null and v_scope is not null and not (v_chapter = any (v_scope)) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;

  return (
    with t as (
      select p.id, p.subject_key, p.ledger, p.method, p.amount_cents, p.received_on, p.reference, p.state, p.created_at,
             s.chapter_id, s.dem_id, s.name_en, s.name_bg, r.number as receipt_number, r.state as receipt_state
        from public.dues_payments p
        join lateral internal.dues_subject(p.person_id, p.user_id) s on true
        left join public.dues_receipts r on r.payment_id = p.id
       where (v_scope is null or s.chapter_id = any (v_scope)) and (v_chapter is null or s.chapter_id = v_chapter)
         and (v_from is null or p.received_on >= v_from) and (v_to is null or p.received_on <= v_to)
         and (v_method is null or p.method = v_method) and (v_state is null or p.state = v_state)
         and (v_ledger is null or p.ledger = v_ledger)
    ), page as (
      select * from t order by t.received_on desc, t.created_at desc, t.id limit v_limit offset v_offset
    )
    select pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from t)::int,
      'validCents', pg_catalog.jsonb_build_object(
         'current', coalesce((select pg_catalog.sum(t.amount_cents) from t where t.state = 'valid' and t.ledger = 'current'), 0),
         'legacy', coalesce((select pg_catalog.sum(t.amount_cents) from t where t.state = 'valid' and t.ledger = 'legacy'), 0)),
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', x.id, 'personId', x.subject_key, 'displayName', internal.loc(x.name_en, x.name_bg), 'demId', x.dem_id,
          'chapterId', x.chapter_id,
          'chapterName', (select internal.loc(c.name_en, c.name_bg) from public.chapters c where c.id = x.chapter_id),
          'ledger', x.ledger, 'method', x.method, 'amountCents', x.amount_cents, 'receivedOn', x.received_on,
          'reference', x.reference, 'state', x.state, 'receiptNumber', x.receipt_number, 'receiptState', x.receipt_state,
          'recordedAt', internal.iso(x.created_at))
          order by x.received_on desc, x.created_at desc, x.id) from page x), '[]'::jsonb)));
end $$;

revoke all on function public.dues_payments_list(jsonb, int, int) from public, anon;
grant execute on function public.dues_payments_list(jsonb, int, int) to authenticated;
