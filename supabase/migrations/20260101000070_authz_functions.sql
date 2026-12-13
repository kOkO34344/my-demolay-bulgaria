-- Permission functions: exact ports of apps/member/src/auth/scope.ts and policy.ts. The generated
-- golden corpus (supabase/tests/golden/can_cases.json, 20_can_parity.sql) decides correctness.
--
-- Any function that accepts an arbitrary uid lives in `internal` (nobody but definer code can call it).
-- `app.*` helpers are uid-less (they bind to auth.uid()) and are the only ones policies may call.
-- Every can*, chapters_for, holds_* and can_for call raises PT422 dbCore.errors.unknownPermission on
-- a permission code that is not in app.permissions: an unknown code never yields an empty grant set.

create function internal.assert_permission(p_permission text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_permission is null or not exists (select 1 from app.permissions p where p.code = p_permission) then
    perform internal.raise_validation('dbCore.errors.unknownPermission', pg_catalog.jsonb_build_object('permission', p_permission));
  end if;
end $$;

-- Exact port of resolveGrantScope.
create function internal.resolve_scope(g text, a text, a_ch uuid[], home uuid, out level text, out chapter_ids uuid[])
language plpgsql immutable set search_path = '' as $$
declare
  a_ch_s boolean := a in ('chapter', 'multi_chapter');
begin
  if g = 'self' or a = 'self' then
    level := 'self'; chapter_ids := null;
  elsif g in ('chapter', 'multi_chapter') then
    if a_ch_s then
      level := a; chapter_ids := (select array_agg(distinct x order by x) from unnest(a_ch) x);
    else
      level := 'chapter'; chapter_ids := array[home];
    end if;
  elsif a_ch_s then
    level := a; chapter_ids := (select array_agg(distinct x order by x) from unnest(a_ch) x);
  elsif g = 'system' and a = 'system' then
    level := 'system'; chapter_ids := null;
  else
    level := 'national'; chapter_ids := null;
  end if;
end $$;

-- Parents' active links: only open links whose parent is active (bug 1: never an unlinked child).
create function internal.linked_children(p_uid uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(l.child_id), '{}'::uuid[])
    from public.parent_child_links l
    join public.members p on p.user_id = l.parent_id and p.status = 'active'
   where l.parent_id = p_uid and l.ended_at is null
$$;

create function internal.effective_grants_for(p_uid uuid, p_at timestamptz default internal.now())
returns table (permission text, scope_level text, chapter_ids uuid[], national_only boolean, linked boolean, source text, source_id uuid)
language sql stable security definer set search_path = '' as $$
  -- locked accounts: zero rows, even for a system administrator
  with m as (
    select user_id, member_type, chapter_id as home from public.members where user_id = p_uid and status = 'active'
  )
  select g.permission, r.level, r.chapter_ids, false, g.linked, 'member_type'::text, null::uuid
    from m
    join app.member_type_grants g using (member_type)
    cross join lateral internal.resolve_scope(g.scope_level, 'chapter', array[m.home], m.home) r
  union all
  select g.permission, r.level, r.chapter_ids, g.national_only, g.linked, 'role'::text, ra.id
    from m
    join public.role_assignments ra on ra.user_id = m.user_id and ra.ended_at is null
    join app.role_grants g on g.role = ra.role
    cross join lateral internal.resolve_scope(g.scope_level, ra.scope_level, ra.chapter_ids, m.home) r
  union all
  select sa.permission, sa.scope_level, sa.chapter_ids, false, false, 'special_assignment'::text, sa.id
    from m
    join public.special_assignments sa on sa.user_id = m.user_id
   where (sa.revoked_at is null or sa.revoked_at > p_at) and sa.starts_at <= p_at and p_at < sa.ends_at
$$;

-- Exact port of scopeCovers. `t` is the PolicyTarget as jsonb: absent keys differ from JSON null.
create function internal.scope_covers(lvl text, sc uuid[], subj uuid, t jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  sc_ uuid[] := coalesce(sc, '{}');
  tids uuid[] := coalesce(array(select internal.try_uuid(x) from jsonb_array_elements_text(coalesce(t -> 'chapterIds', '[]'::jsonb)) x), '{}');
  has_cid boolean := t ? 'chapterId';
  cid uuid := case when jsonb_typeof(t -> 'chapterId') = 'string' then internal.try_uuid(t ->> 'chapterId') end;
  has_o boolean := t ? 'ownerId';
  is_own boolean := (t ? 'ownerId') and internal.try_uuid(t ->> 'ownerId') = subj;
  constrained boolean := (t ? 'chapterId') or cardinality(tids) > 0 or (t ? 'level');
begin
  if lvl in ('national', 'system') then
    return true;
  end if;
  if lvl = 'self' then
    return case when has_o then is_own else not constrained end;
  end if;
  -- chapter / multi_chapter
  if not constrained then
    return case when has_o then is_own else true end;
  end if;
  if t ->> 'level' = 'national' then
    return false;
  end if;
  if cardinality(tids) > 0 and not (tids <@ sc_) then
    return false;
  end if;
  if has_cid and jsonb_typeof(t -> 'chapterId') = 'null' then
    return cardinality(tids) > 0;
  end if;
  if jsonb_typeof(t -> 'chapterId') = 'string' and (cid is null or not (cid = any (sc_))) then
    return false;
  end if;
  return true;
end $$;

-- Does the target address chapter-level objects (as opposed to national ones)?
create function internal.is_chapter_target(t jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select (t ->> 'level') is distinct from 'national'
     and (coalesce(jsonb_typeof(t -> 'chapterId') = 'string', false)
          or jsonb_array_length(coalesce(t -> 'chapterIds', '[]'::jsonb)) > 0)
$$;

create function internal.can_for(p_uid uuid, p text, t jsonb default '{}', p_at timestamptz default internal.now())
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.assert_permission(p);
  if p_uid is null then
    return false;
  end if;
  return exists (
    select 1 from internal.effective_grants_for(p_uid, p_at) g
     where g.permission = p
       and not (g.national_only and internal.is_chapter_target(t))                         -- 1 nationalOnly deny
       and ((g.linked and g.scope_level = 'self' and t ? 'ownerId'                         -- 2 linked allow
             and internal.try_uuid(t ->> 'ownerId') = any (internal.linked_children(p_uid)))
         or internal.scope_covers(g.scope_level, g.chapter_ids, p_uid, t)));              -- 3 scopeCovers
end $$;

-- Highest-ranked open role (ties broken by code) and broadest scope level of the open roles.
create function internal.primary_role(p_uid uuid, p_at timestamptz default internal.now()) returns text
language sql stable security definer set search_path = '' as $$
  select ra.role
    from public.role_assignments ra
    join app.roles r on r.code = ra.role
   where ra.user_id = p_uid and ra.ended_at is null
   order by r.rank desc, ra.role
   limit 1
$$;

create function internal.broadest_scope(p_uid uuid, p_at timestamptz default internal.now()) returns text
language sql stable security definer set search_path = '' as $$
  select (array['chapter', 'chapter', 'multi_chapter', 'national', 'system'])[coalesce(max(
           pg_catalog.array_position(array['self', 'chapter', 'multi_chapter', 'national', 'system'], ra.scope_level)), 2)]
    from public.role_assignments ra
   where ra.user_id = p_uid and ra.ended_at is null
$$;

-- ---------------------------------------------------------------------------------------------
-- app.* : uid-less helpers bound to auth.uid(); STABLE SECURITY DEFINER; EXECUTE to authenticated.
-- ---------------------------------------------------------------------------------------------
create function app.can(p text, t jsonb default '{}') returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.can_for((select auth.uid()), p, t, internal.now())
$$;

create function app.can_anywhere(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.can_for((select auth.uid()), p, '{}'::jsonb, internal.now())
$$;

create function app.can_in_chapter(p text, p_chapter uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.can_for((select auth.uid()), p, pg_catalog.jsonb_build_object('chapterId', p_chapter), internal.now())
$$;

create function app.can_national(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.can_for((select auth.uid()), p, '{"chapterId":null,"level":"national"}'::jsonb, internal.now())
$$;

-- A null chapter means a national object (eventTarget / resourceTarget).
create function app.can_obj(p text, p_chapter uuid, p_owner uuid default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.can_for(
    (select auth.uid()), p,
    (case when p_chapter is null then '{"chapterId":null,"level":"national"}'::jsonb
          else pg_catalog.jsonb_build_object('chapterId', p_chapter) end)
    || (case when p_owner is null then '{}'::jsonb else pg_catalog.jsonb_build_object('ownerId', p_owner) end),
    internal.now())
$$;

create function app.can_owner(p text, p_owner uuid, p_chapter uuid default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.can_for(
    (select auth.uid()), p,
    pg_catalog.jsonb_build_object('ownerId', p_owner)
    || (case when p_chapter is null then '{}'::jsonb else pg_catalog.jsonb_build_object('chapterId', p_chapter) end),
    internal.now())
$$;

create function app.can_any_chapter(p text, p_ids uuid[]) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.assert_permission(p);
  return exists (
    select 1 from unnest(coalesce(p_ids, '{}'::uuid[])) c
     where internal.can_for((select auth.uid()), p, pg_catalog.jsonb_build_object('chapterId', c), internal.now()));
end $$;

create function app.can_all_chapters(p text, p_ids uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.can_for((select auth.uid()), p,
    pg_catalog.jsonb_build_object('chapterId', null, 'chapterIds', pg_catalog.to_jsonb(coalesce(p_ids, '{}'::uuid[]))), internal.now())
$$;

-- Organisation-wide audiences need the permission anywhere; otherwise any addressed chapter covered.
create function app.can_read_addressed(p text, p_audience_scope text, p_ids uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p_audience_scope in ('national', 'europe') then app.can_anywhere(p)
              else app.can_any_chapter(p, p_ids) end
$$;

create function app.can_any_of(p_perms text[], t jsonb default '{}') returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  q text;
begin
  -- every code is validated first, so an unknown one never hides behind a short-circuiting true
  foreach q in array coalesce(p_perms, '{}'::text[]) loop
    perform internal.assert_permission(q);
  end loop;
  return exists (select 1 from unnest(p_perms) x where internal.can_for((select auth.uid()), x, t, internal.now()));
end $$;

-- Leadership audience = subjects who can author content or run events for the addressed chapters.
create function app.is_leadership_for(p_audience_scope text, p_ids uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_audience_scope in ('national', 'europe') then
      app.can_any_of(array['post.create', 'event.create'], '{}'::jsonb)
    else exists (select 1 from unnest(coalesce(p_ids, '{}'::uuid[])) c
                  where app.can_any_of(array['post.create', 'event.create'], pg_catalog.jsonb_build_object('chapterId', c)))
  end
$$;

create function app.chapters_for(p text) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.assert_permission(p);
  return (
    select coalesce(array_agg(distinct c), '{}'::uuid[])
      from internal.effective_grants_for((select auth.uid()), internal.now()) g
     cross join lateral unnest(
       case when g.scope_level in ('chapter', 'multi_chapter') then g.chapter_ids
            when g.scope_level in ('national', 'system') and not g.national_only then (select array_agg(id) from public.chapters)
            else '{}'::uuid[] end) c
     where g.permission = p);
end $$;

create function app.holds_all_chapters(p text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.assert_permission(p);
  return exists (select 1 from internal.effective_grants_for((select auth.uid()), internal.now()) g
                  where g.permission = p and g.scope_level in ('national', 'system') and not g.national_only);
end $$;

create function app.holds_national(p text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.assert_permission(p);
  return exists (select 1 from internal.effective_grants_for((select auth.uid()), internal.now()) g
                  where g.permission = p and g.scope_level in ('national', 'system'));
end $$;

create function app.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m where m.user_id = (select auth.uid()) and m.status = 'active')
$$;

-- The caller's home chapter plus the chapters of their open chapter-level roles. Empty when locked.
create function app.my_chapter_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct c), '{}'::uuid[])
    from (
      select m.chapter_id as c from public.members m where m.user_id = (select auth.uid()) and m.status = 'active'
      union
      select unnest(ra.chapter_ids)
        from public.role_assignments ra
        join public.members m on m.user_id = ra.user_id and m.status = 'active'
       where ra.user_id = (select auth.uid()) and ra.ended_at is null and ra.chapter_ids is not null
    ) x
$$;

revoke all on function internal.assert_permission(text), internal.resolve_scope(text, text, uuid[], uuid),
  internal.linked_children(uuid), internal.effective_grants_for(uuid, timestamptz),
  internal.scope_covers(text, uuid[], uuid, jsonb), internal.is_chapter_target(jsonb),
  internal.can_for(uuid, text, jsonb, timestamptz), internal.primary_role(uuid, timestamptz),
  internal.broadest_scope(uuid, timestamptz) from public, anon, authenticated;

revoke all on function app.can(text, jsonb), app.can_anywhere(text), app.can_in_chapter(text, uuid),
  app.can_national(text), app.can_obj(text, uuid, uuid), app.can_owner(text, uuid, uuid),
  app.can_any_chapter(text, uuid[]), app.can_all_chapters(text, uuid[]), app.can_read_addressed(text, text, uuid[]),
  app.can_any_of(text[], jsonb), app.is_leadership_for(text, uuid[]), app.chapters_for(text),
  app.holds_all_chapters(text), app.holds_national(text), app.is_active(), app.my_chapter_ids()
  from public, anon;
grant execute on function app.can(text, jsonb), app.can_anywhere(text), app.can_in_chapter(text, uuid),
  app.can_national(text), app.can_obj(text, uuid, uuid), app.can_owner(text, uuid, uuid),
  app.can_any_chapter(text, uuid[]), app.can_all_chapters(text, uuid[]), app.can_read_addressed(text, text, uuid[]),
  app.can_any_of(text[], jsonb), app.is_leadership_for(text, uuid[]), app.chapters_for(text),
  app.holds_all_chapters(text), app.holds_national(text), app.is_active(), app.my_chapter_ids()
  to authenticated;
