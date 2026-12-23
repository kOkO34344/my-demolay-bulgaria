-- M2i.1: grants. The five public functions are executable by signed-in users only; the internal helpers by nobody but definer code.
revoke all on function public.add_event(jsonb, uuid, uuid), public.fill_event_details(uuid, jsonb, integer, uuid),
  public.dismiss_event_placeholder(uuid, text, integer, uuid), public.my_event_prompts() from public, anon;
grant execute on function public.add_event(jsonb, uuid, uuid), public.fill_event_details(uuid, jsonb, integer, uuid),
  public.dismiss_event_placeholder(uuid, text, integer, uuid), public.my_event_prompts() to authenticated;
revoke all on function internal.event_chapter_officers(uuid) from public, anon, authenticated;
