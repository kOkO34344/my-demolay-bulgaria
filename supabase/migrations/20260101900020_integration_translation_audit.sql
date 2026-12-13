-- Integration (M3.7), audit registration. The translation actions are registered by content as well
-- (on conflict do nothing). Events and resources are guarded with entity types 'event' and 'resource',
-- and their allowed lists (written by M3.2 and M3.3) lack the translation actions that the review
-- queue needs. This is the only edit of a registry row in M3. The deferred guard reads the registry row
-- at commit, so no second trigger is created. posts and post_translations already allow both actions.
insert into app.audit_actions (code) values ('translation.updated'), ('translation.reviewed')
on conflict do nothing;

do $$
declare
  v_rows int;
begin
  update internal.require_audit_registry
     set allowed_actions = (select array(select distinct a from unnest(allowed_actions || array['translation.updated', 'translation.reviewed']) a order by a))
   where table_name in ('public.events'::regclass, 'public.resources'::regclass);
  get diagnostics v_rows = row_count;
  if v_rows < 2 then
    raise exception 'translation audit widening expected 2 registry rows, updated %', v_rows;
  end if;
end $$;
