-- The old-debts filter of the member table (M2f.7): `state = 'legacy'` keeps the people who have an old-debts ledger, so the
-- Old debts tab of /treasury pages on the server instead of filtering one page in the browser. Same signature, scope and
-- answer as 950060; only the state list grows by one value.
create or replace function public.dues_members(p_filter jsonb default '{}', p_limit int default 50, p_offset int default 0) returns jsonb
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
  if v_state is not null and v_state not in ('paid_up', 'arrears', 'credit', 'no_account', 'birth_date_missing', 'no_dem_id', 'owes', 'legacy') then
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
              or (v_state = 'owes' and d.owes)
              or (v_state = 'legacy' and d.has_legacy))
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
