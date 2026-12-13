-- Integration (M3.7), chapter_summaries (port of chapterRepository.summaries and summarizeChapter).
-- Counts, the chapter name and one timestamp only: no member data leaves the function. Visibility
-- (open question Q-CS1, default): holders of chapter.directory.read, for the chapters that grant covers.
-- pendingApprovalCount is posts waiting for approval plus draft events waiting for event.approve.
create function public.chapter_summaries() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_now timestamptz := internal.now();
  v_items jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('integration.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('chapter.directory.read') then
    perform internal.raise_forbidden('integration.errors.forbidden', 'permission_denied');
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'chapterId', c.id,
           'name', internal.loc(c.name_en, c.name_bg),
           'status', c.status,
           'memberCount', (select pg_catalog.count(*) from public.members m where m.chapter_id = c.id and m.member_type <> 'parent'),
           'activeMemberCount', (select pg_catalog.count(*) from public.members m where m.chapter_id = c.id and m.member_type <> 'parent' and m.status = 'active'),
           'leaderCount', (select pg_catalog.count(*) from public.members m
                            where m.chapter_id = c.id and m.member_type <> 'parent' and m.status = 'active'
                              and (internal.can_for(m.user_id, 'post.create', pg_catalog.jsonb_build_object('chapterId', c.id), v_now)
                                   or internal.can_for(m.user_id, 'event.create', pg_catalog.jsonb_build_object('chapterId', c.id), v_now))),
           'upcomingEventCount', (ec.v ->> 'upcoming')::int,
           'publishedAnnouncementCount30d', (pc.v ->> 'published30d')::int,
           'pendingApprovalCount', (pc.v ->> 'submitted')::int + (ec.v ->> 'pending')::int,
           'lastActivityAt', internal.iso(greatest(
              (select max(case when p.status = 'published' then p.published_at else p.updated_at end) from public.posts p
                where p.chapter_id = c.id or c.id = any (p.chapter_ids)),
              (select max(e.updated_at) from public.events e where e.chapter_id = c.id)))
         ) order by c.id), '[]'::jsonb)
    into v_items
    from public.chapters c
   cross join lateral (select internal.post_counts(c.id) as v) pc
   cross join lateral (select internal.event_counts(c.id) as v) ec
   where c.id = any (app.chapters_for('chapter.directory.read'));
  return pg_catalog.jsonb_build_object('items', v_items, 'total', pg_catalog.jsonb_array_length(v_items));
end $$;

revoke all on function public.chapter_summaries() from public, anon;
grant execute on function public.chapter_summaries() to authenticated;
