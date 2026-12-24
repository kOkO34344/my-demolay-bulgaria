-- M2i.1: who hears about a member-added event: the active Master Councillor, Chairman and Secretary of the chapter, read from the
-- open role assignments (so it stays correct when M2e projects its office terms into the same table). No system administrators.
create function internal.event_chapter_officers(p_chapter uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(distinct ra.user_id order by ra.user_id), '{}'::uuid[])
    from public.role_assignments ra
    join public.members m on m.user_id = ra.user_id and m.status = 'active'
   where ra.ended_at is null and ra.role in ('ch_mc', 'ch_chairman', 'ch_sec') and p_chapter = any (ra.chapter_ids)
$$;
