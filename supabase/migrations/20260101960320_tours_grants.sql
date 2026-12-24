-- M2g.10: grants. The three public functions are executable by signed-in users only; the table has no
-- grant at all (own rows are reached through the functions), and the key list is for definer code only.
revoke all on function public.tours_seen_mine(), public.tours_mark_seen(text[]), public.tours_reset_mine()
  from public, anon;
grant execute on function public.tours_seen_mine(), public.tours_mark_seen(text[]), public.tours_reset_mine()
  to authenticated;
revoke all on function internal.tour_keys() from public, anon, authenticated;
