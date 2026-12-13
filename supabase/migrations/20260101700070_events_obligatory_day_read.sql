-- obligatory_day_events(p_year): read model of the obligatory-day progress panel (no notes, location or
-- participants). Behaviour of the mock `obligatoryDayEvents` of M2b.1: only events the caller can read
-- (app.can_view_event_row), published (so not cancelled) and tagged, whose start falls in the calendar
-- year p_year in Europe/Sofia, earliest first. A read: no audit. Explicit key whitelist.

create function public.obligatory_day_events(p_year int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz;
  v_to timestamptz;
begin
  if (select auth.uid()) is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_year is null or p_year < 2000 or p_year > 2100 then
    perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('year', 'validation.invalid'));
  end if;
  v_from := pg_catalog.make_timestamptz(p_year, 1, 1, 0, 0, 0, 'Europe/Sofia');
  v_to := pg_catalog.make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'Europe/Sofia');
  return pg_catalog.jsonb_build_object('items', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'eventId', e.id,
             'chapterId', e.chapter_id,
             'scope', e.scope,
             'day', e.obligatory_day,
             'title', internal.loc(coalesce(nullif(e.title_en, ''), e.title_bg), coalesce(nullif(e.title_bg, ''), e.title_en)),
             'startsAt', internal.iso(e.starts_at),
             'endsAt', internal.iso(e.ends_at)) order by e.starts_at, e.id)
      from public.events e
     where e.status = 'published' and e.obligatory_day is not null
       and e.starts_at >= v_from and e.starts_at < v_to
       and app.can_view_event_row(e.status, e.chapter_id)), '[]'::jsonb));
end $$;

revoke all on function public.obligatory_day_events(int) from public, anon;
grant execute on function public.obligatory_day_events(int) to authenticated;
