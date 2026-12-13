-- Content (M3.1), read RPCs. SECURITY DEFINER with an explicit gate, because person refs, totals and
-- per-caller flags need internal.*. Every returned row satisfies app.can_view_post_row with the same
-- arguments as the posts policy, so the visible set equals the RLS set. Exact-key jsonb via
-- internal.post_json. No view exists for these (invoker views may not reference internal).

-- list_posts(p_query): {items, total}.
--   keys: feed (all|national|europe|chapter), status (draft|submitted|published|archived|all), scope
--   (national|europe|chapter|multi_chapter|all), chapterId, search, unreadOnly, pinnedOnly, authoredByMe,
--   awaitingMyReview, limit, page, pageSize (cap 100). Unknown keys raise PT422.
--   With a `feed` and no `status` only published posts are listed (the member feed); without either,
--   every post the caller may see is listed. Feed order is pinned first then newest publication;
--   otherwise the most recently updated first.
create function public.list_posts(p_query jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_q jsonb := coalesce(p_query, '{}'::jsonb);
  v_err jsonb := '{}'::jsonb;
  v_key text;
  v_feed text;
  v_status text;
  v_scope text;
  v_chapter uuid;
  v_search text;
  v_pat text;
  v_unread boolean;
  v_pinned boolean;
  v_mine boolean;
  v_await boolean;
  v_limit int;
  v_page int;
  v_size int;
  v_fo boolean;
  v_my uuid[];
  v_out jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if pg_catalog.jsonb_typeof(v_q) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('query', 'validation.invalid'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(v_q) k loop
    if v_key not in ('feed', 'status', 'scope', 'chapterId', 'search', 'unreadOnly', 'pinnedOnly', 'authoredByMe',
                     'awaitingMyReview', 'limit', 'page', 'pageSize') then
      v_err := internal.post_err(v_err, v_key, 'validation.invalid');
    end if;
  end loop;
  v_feed := nullif(v_q ->> 'feed', '');
  if v_feed is not null and v_feed not in ('all', 'national', 'europe', 'chapter') then
    v_err := internal.post_err(v_err, 'feed', 'validation.selectOption');
  end if;
  v_status := nullif(v_q ->> 'status', '');
  if v_status is not null and v_status not in ('all', 'draft', 'submitted', 'published', 'archived') then
    v_err := internal.post_err(v_err, 'status', 'validation.selectOption');
  end if;
  v_scope := nullif(v_q ->> 'scope', '');
  if v_scope is not null and v_scope not in ('all', 'national', 'europe', 'chapter', 'multi_chapter') then
    v_err := internal.post_err(v_err, 'scope', 'validation.selectOption');
  end if;
  if v_q ? 'chapterId' and pg_catalog.jsonb_typeof(v_q -> 'chapterId') <> 'null' then
    v_chapter := internal.try_uuid(v_q ->> 'chapterId');
    if v_chapter is null then
      v_err := internal.post_err(v_err, 'chapterId', 'validation.invalid');
    end if;
  end if;
  if v_q ? 'search' and pg_catalog.jsonb_typeof(v_q -> 'search') = 'string' then
    v_search := pg_catalog.btrim(v_q ->> 'search');
  elsif v_q ? 'search' and pg_catalog.jsonb_typeof(v_q -> 'search') <> 'null' then
    v_err := internal.post_err(v_err, 'search', 'validation.invalid');
  end if;
  foreach v_key in array array['unreadOnly', 'pinnedOnly', 'authoredByMe', 'awaitingMyReview'] loop
    if v_q ? v_key and pg_catalog.jsonb_typeof(v_q -> v_key) not in ('boolean', 'null') then
      v_err := internal.post_err(v_err, v_key, 'validation.invalid');
    end if;
  end loop;
  foreach v_key in array array['limit', 'page', 'pageSize'] loop
    if v_q ? v_key and pg_catalog.jsonb_typeof(v_q -> v_key) <> 'null'
       and (pg_catalog.jsonb_typeof(v_q -> v_key) <> 'number' or (v_q ->> v_key)::numeric <> pg_catalog.trunc((v_q ->> v_key)::numeric)
            or (v_q ->> v_key)::numeric < 1) then
      v_err := internal.post_err(v_err, v_key, 'validation.invalidNumber');
    end if;
  end loop;
  if v_err <> '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', v_err);
  end if;

  v_unread := coalesce((v_q ->> 'unreadOnly')::boolean, false);
  v_pinned := coalesce((v_q ->> 'pinnedOnly')::boolean, false);
  v_mine := coalesce((v_q ->> 'authoredByMe')::boolean, false);
  v_await := coalesce((v_q ->> 'awaitingMyReview')::boolean, false);
  v_limit := (v_q ->> 'limit')::int;
  v_page := coalesce((v_q ->> 'page')::int, 1);
  v_size := least(coalesce((v_q ->> 'pageSize')::int, v_limit, 25), 100);
  if v_feed is not null and v_status is null then
    v_status := 'published';
  end if;
  if v_status = 'all' then
    v_status := null;
  end if;
  if v_scope = 'all' then
    v_scope := null;
  end if;
  v_fo := v_status = 'published' or v_feed is not null or v_unread or v_pinned;
  v_my := app.my_chapter_ids();
  if v_search is not null and v_search <> '' then
    v_pat := '%' || pg_catalog.regexp_replace(v_search, '([\\%_])', '\\\1', 'g') || '%';
  end if;

  with matched as (
    select p.id, p.pinned, p.published_at, p.updated_at
      from public.posts p
     where app.can_view_post_row(p.status, p.audience_scope, p.chapter_ids, p.audience_visibility, p.author_id)
       and (v_feed is null or v_feed = 'all'
            or (v_feed = 'national' and p.audience_scope = 'national')
            or (v_feed = 'europe' and p.audience_scope = 'europe')
            or (v_feed = 'chapter' and p.audience_scope in ('chapter', 'multi_chapter') and p.chapter_ids && v_my))
       and (v_status is null or p.status = v_status)
       and (v_scope is null or p.audience_scope = v_scope)
       and (v_chapter is null or p.chapter_id = v_chapter or v_chapter = any (p.chapter_ids))
       and (v_pat is null or exists (select 1 from public.post_translations t
                                      where t.post_id = p.id and (t.title ilike v_pat or t.summary ilike v_pat or t.body ilike v_pat)))
       and (not v_unread or (p.status = 'published' and not exists (select 1 from public.post_reads r where r.post_id = p.id and r.user_id = v_uid)))
       and (not v_pinned or p.pinned)
       and (not v_mine or p.author_id = v_uid)
       and (not v_await
            or (p.status = 'submitted' and p.author_id <> v_uid and app.can_post('post.approve', p.audience_scope, p.chapter_ids))
            or (p.status = 'published' and p.public_requested and p.public_approved_by is null
                and internal.is_adult(v_uid, v_at) and app.can_post('post.approve', p.audience_scope, p.chapter_ids)))
  ),
  paged as (
    select m.id,
           row_number() over (order by case when v_fo and m.pinned then 0 else 1 end,
                                       case when v_fo then coalesce(m.published_at, m.updated_at) else m.updated_at end desc, m.id) as rn
      from matched m
     order by rn
     limit v_size offset (v_page - 1) * v_size
  )
  select pg_catalog.jsonb_build_object(
           'items', coalesce((select pg_catalog.jsonb_agg(internal.post_json(g.id, v_uid) order by g.rn) from paged g), '[]'::jsonb),
           'total', (select count(*) from matched))
    into v_out;
  return v_out;
end $$;

create function public.get_post(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_post public.posts%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  select * into v_post from public.posts where id = p_id;
  if not found or not app.can_view_post_row(v_post.status, v_post.audience_scope, v_post.chapter_ids, v_post.audience_visibility, v_post.author_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return internal.post_json(p_id, v_uid);
end $$;

-- Related posts: the stored related ids that are published and visible, in stored order, topped up to
-- three with the newest visible published posts of the same chapter (or the same scope).
create function public.get_related_posts(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_post public.posts%rowtype;
  v_ids uuid[];
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  select * into v_post from public.posts where id = p_id;
  if not found or not app.can_view_post_row(v_post.status, v_post.audience_scope, v_post.chapter_ids, v_post.audience_visibility, v_post.author_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select coalesce(array_agg(r.related_post_id order by r.position), '{}'::uuid[]) into v_ids
    from public.post_related r
    join public.posts q on q.id = r.related_post_id
   where r.post_id = p_id and q.status = 'published'
     and app.can_view_post_row(q.status, q.audience_scope, q.chapter_ids, q.audience_visibility, q.author_id);
  if cardinality(v_ids) < 3 then
    v_ids := v_ids || coalesce((
      select array_agg(s.id order by s.rn) from (
        select q.id, row_number() over (order by q.pinned desc, coalesce(q.published_at, q.updated_at) desc, q.id) as rn
          from public.posts q
         where q.status = 'published' and q.id <> p_id and not (q.id = any (v_ids))
           and (case when v_post.chapter_id is not null then q.chapter_id = v_post.chapter_id else q.audience_scope = v_post.audience_scope end)
           and app.can_view_post_row(q.status, q.audience_scope, q.chapter_ids, q.audience_visibility, q.author_id)
         order by rn limit 3 - cardinality(v_ids)) s), '{}'::uuid[]);
  end if;
  return coalesce((select pg_catalog.jsonb_agg(internal.post_json(x.id, v_uid) order by x.n)
                     from unnest(v_ids) with ordinality x(id, n)), '[]'::jsonb);
end $$;

create function public.post_unread_count() returns int
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  return (select count(*)::int from public.posts p
           where p.status = 'published'
             and app.can_view_post_row(p.status, p.audience_scope, p.chapter_ids, p.audience_visibility, p.author_id)
             and not exists (select 1 from public.post_reads r where r.post_id = p.id and r.user_id = v_uid));
end $$;

revoke all on function public.list_posts(jsonb), public.get_post(uuid), public.get_related_posts(uuid), public.post_unread_count()
  from public, anon;
grant execute on function public.list_posts(jsonb), public.get_post(uuid), public.get_related_posts(uuid), public.post_unread_count()
  to authenticated;
