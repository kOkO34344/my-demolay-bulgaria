-- Gives one hit back to a budget of the current window. invitation-email takes a counter before it
-- sends, so that a replayed call mails once, and returns it when nothing was sent.
create function public.service_counter_release(p_kind text, p_subject text, p_unit text default 'hour') returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_unit is null or p_unit not in ('hour', 'day') then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_unit"}');
  end if;
  update public.service_counters c
     set hits = c.hits - 1
   where c.key = pg_catalog.encode(sha256(pg_catalog.convert_to(p_kind || ':' || p_subject, 'utf8')), 'hex')
     and c.window_start = pg_catalog.date_trunc(p_unit, internal.now() at time zone 'UTC') at time zone 'UTC'
     and c.hits > 0;
end $$;

revoke all on function public.service_counter_release(text, text, text) from public, anon, authenticated;
grant execute on function public.service_counter_release(text, text, text) to service_role;
