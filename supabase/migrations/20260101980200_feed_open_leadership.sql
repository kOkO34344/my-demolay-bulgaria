-- M2i.6: the open feed gives every member type post.create, post.update and post.submit, so those three
-- permissions no longer tell an officer from a member. Every rule below that used post.create as "holds an office
-- that writes posts" (the leadership audience of posts and resources, the leadership recipients of a post, the
-- chapter summary's leader count) now asks for translation.create instead: exactly the roles that hold post.create
-- hold it, and no member type does (the same probe as OFFICE_PERMISSION in apps/member/src/auth/policy.ts).
-- Each object is the latest body, changed only in the permission named above.
-- Band-order trap: M2e to M2h must not replace any of these objects from an older body.

create or replace function app.is_leadership_for(p_audience_scope text, p_ids uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_audience_scope in ('national', 'europe') then
      app.can_any_of(array['translation.create', 'event.create'], '{}'::jsonb)
    else exists (select 1 from unnest(coalesce(p_ids, '{}'::uuid[])) c
                  where app.can_any_of(array['translation.create', 'event.create'], pg_catalog.jsonb_build_object('chapterId', c)))
  end
$$;

create or replace function internal.post_audience_recipients(p_id uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  p record;
  v_at timestamptz := internal.now();
  v_org boolean;
begin
  select * into p from public.posts where id = p_id;
  if not found then
    return '{}'::uuid[];
  end if;
  v_org := p.audience_scope in ('national', 'europe');
  return (
    select coalesce(array_agg(m.user_id order by m.user_id), '{}'::uuid[])
      from public.members m
     where m.status = 'active'
       and (v_org
            or m.chapter_id = any (p.chapter_ids)
            or exists (select 1 from public.role_assignments ra
                        where ra.user_id = m.user_id and ra.ended_at is null
                          and ra.scope_level in ('chapter', 'multi_chapter') and ra.chapter_ids && p.chapter_ids))
       and (case when v_org then internal.can_for(m.user_id, 'feed.read', '{}'::jsonb, v_at)
                 else exists (select 1 from unnest(p.chapter_ids) c
                               where internal.can_for(m.user_id, 'feed.read', pg_catalog.jsonb_build_object('chapterId', c), v_at)) end)
       and (p.audience_visibility = 'all_members'
            or (case when v_org then internal.can_for(m.user_id, 'translation.create', '{}'::jsonb, v_at)
                                  or internal.can_for(m.user_id, 'event.create', '{}'::jsonb, v_at)
                     else exists (select 1 from unnest(p.chapter_ids) c
                                   where internal.can_for(m.user_id, 'translation.create', pg_catalog.jsonb_build_object('chapterId', c), v_at)
                                      or internal.can_for(m.user_id, 'event.create', pg_catalog.jsonb_build_object('chapterId', c), v_at)) end)));
end $$;

create or replace function internal.resource_visible_to(
  p_uid uuid, p_chapter uuid, p_status text, p_category text, p_visibility text, p_at timestamptz) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_target jsonb := case when p_chapter is null then '{"chapterId":null,"level":"national"}'::jsonb
                         else pg_catalog.jsonb_build_object('chapterId', p_chapter) end;
begin
  if p_uid is null then
    return false;
  end if;
  if p_status = 'archived' then
    return internal.can_for(p_uid, 'resource.archive', v_target, p_at);
  end if;
  -- "anywhere" (an empty target) for national rows, the row's chapter otherwise
  if not internal.can_for(p_uid, 'resource.read', case when p_chapter is null then '{}'::jsonb else v_target end, p_at) then
    return false;
  end if;
  if p_category = 'rituals'
     and not internal.can_for(p_uid, 'ritual.read', case when p_chapter is null then '{}'::jsonb else v_target end, p_at) then
    return false;
  end if;
  if p_visibility = 'leadership' then
    return internal.can_for(p_uid, 'translation.create', case when p_chapter is null then '{}'::jsonb else v_target end, p_at)
        or internal.can_for(p_uid, 'event.create', case when p_chapter is null then '{}'::jsonb else v_target end, p_at);
  end if;
  return true;
end $$;

drop policy resources_select_member on public.resources;
create policy resources_select_member on public.resources for select to authenticated
  using (
    case when status = 'archived' then
         chapter_id = any ((select app.chapters_for('resource.archive'))::uuid[])
      or (chapter_id is null and (select app.holds_national('resource.archive')))
    else
      ( chapter_id = any ((select app.chapters_for('resource.read'))::uuid[])
        or (chapter_id is null and (select app.can_anywhere('resource.read'))) )
      and ( category <> 'rituals'
        or chapter_id = any ((select app.chapters_for('ritual.read'))::uuid[])
        or (chapter_id is null and (select app.can_anywhere('ritual.read'))) )
      and ( visibility = 'all_members'
        or chapter_id = any ((select app.chapters_for('translation.create'))::uuid[])
        or chapter_id = any ((select app.chapters_for('event.create'))::uuid[])
        or (chapter_id is null and ((select app.can_anywhere('translation.create')) or (select app.can_anywhere('event.create')))) )
    end );

create or replace function internal.translation_visible(p_type text, p_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_type = 'announcement' then
    return exists (select 1 from public.posts p
                    where p.id = p_id
                      and app.can_view_post_row(p.status, p.audience_scope, p.chapter_ids, p.audience_visibility, p.author_id));
  elsif p_type = 'event' then
    return exists (select 1 from public.events e
                    where e.id = p_id
                      and ((e.status <> 'draft' and (
                              app.holds_all_chapters('event.read')
                           or e.chapter_id = any (app.chapters_for('event.read'))
                           or (e.chapter_id is null and app.can_anywhere('event.read'))))
                        or (e.status = 'draft' and (
                              app.holds_all_chapters('event.update')
                           or e.chapter_id = any (app.chapters_for('event.update'))
                           or (e.chapter_id is null and app.holds_national('event.update'))))));
  elsif p_type = 'resource' then
    return exists (select 1 from public.resources r
                    where r.id = p_id
                      and case when r.status = 'archived' then
                               r.chapter_id = any (app.chapters_for('resource.archive'))
                            or (r.chapter_id is null and app.holds_national('resource.archive'))
                          else
                               (r.chapter_id = any (app.chapters_for('resource.read'))
                                or (r.chapter_id is null and app.can_anywhere('resource.read')))
                           and (r.category <> 'rituals'
                                or r.chapter_id = any (app.chapters_for('ritual.read'))
                                or (r.chapter_id is null and app.can_anywhere('ritual.read')))
                           and (r.visibility = 'all_members'
                                or r.chapter_id = any (app.chapters_for('translation.create'))
                                or r.chapter_id = any (app.chapters_for('event.create'))
                                or (r.chapter_id is null and (app.can_anywhere('translation.create') or app.can_anywhere('event.create'))))
                          end);
  end if;
  return false;
end $$;

create or replace function public.chapter_summaries() returns jsonb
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
                              and (internal.can_for(m.user_id, 'translation.create', pg_catalog.jsonb_build_object('chapterId', c.id), v_now)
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
