-- Content (M3.1), helpers. Pure helpers first (no tables of this item needed at creation time);
-- the table-reading helpers are plpgsql, so they bind to the tables of …100020 on first call.
--
-- Naming: the item owns schema objects named post_*, plus public.posts, post_translations,
-- post_photos, post_attachments, post_related, post_reads, post_transitions and the view public_posts.
-- Every function sets search_path = '' and is schema-qualified; time comes from internal.now() only.

-- ---------------------------------------------------------------------------------------------
-- Small pure helpers
-- ---------------------------------------------------------------------------------------------

-- Age >= 18 on the given instant, from member_private.birth_date. A null or missing birth date is
-- NOT an adult (fail safe, mirrors needsAdultApprovalForPublic).
create function internal.is_adult(p_uid uuid, p_at timestamptz default internal.now()) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select internal.age_on(mp.birth_date, (p_at at time zone 'UTC')::date) >= 18
       from public.member_private mp where mp.user_id = p_uid),
    false)
$$;

-- Port of publicSignOffBy: never an actor under 18 (or of unknown age); an adult actor signs an adult
-- author's post off; for a younger author only an adult who may approve. Null = waits for an adult.
create function internal.public_signoff_by(p_actor uuid, p_author uuid, p_actor_may_approve boolean) returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when not internal.is_adult(p_actor) then null
    when internal.is_adult(p_author) then p_actor
    when p_actor_may_approve then p_actor
    else null end
$$;

-- A validation message with parameters, in the encoding the client decodes ("key|{json}").
create function internal.vmsg(p_key text, p_params jsonb default null) returns text
language sql immutable set search_path = '' as $$
  select case when p_params is null then p_key else p_key || '|' || p_params::text end
$$;

-- The PolicyTarget of a post (announcementTarget): national and europe are national objects, a chapter
-- post targets its chapter, a multi-chapter post targets all of its chapters.
create function internal.post_target(p_scope text, p_ids uuid[], p_chapter uuid) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when p_scope in ('national', 'europe') then '{"chapterId":null,"level":"national"}'::jsonb
    when p_scope = 'chapter' then pg_catalog.jsonb_build_object('chapterId', coalesce(p_chapter, p_ids[1]))
    else pg_catalog.jsonb_build_object('chapterId', null, 'chapterIds', pg_catalog.to_jsonb(coalesce(p_ids, '{}'::uuid[])))
  end
$$;

-- Display name of a member as {en,bg} (never contact data).
create function internal.member_name(p_uid uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select internal.loc(m.display_name_en, m.display_name_bg) from public.members m where m.user_id = p_uid
$$;

-- ---------------------------------------------------------------------------------------------
-- Policy helpers (app, uid-less, STABLE DEFINER)
-- ---------------------------------------------------------------------------------------------

-- The caller holds `perm` for the audience: national and europe nationally, a chapter post in its
-- chapter, a multi-chapter post in ALL of its chapters. can_for is false for a locked caller.
create function app.can_post(p_perm text, p_scope text, p_ids uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_scope in ('national', 'europe') then app.can_national(p_perm)
    when p_scope = 'chapter' then app.can_in_chapter(p_perm, p_ids[1])
    else app.can_all_chapters(p_perm, p_ids)
  end
$$;

-- Row visibility (port of canViewAnnouncement). Published: the audience may read it and, for
-- leadership posts, only leadership. Otherwise the active author, or a holder of any editing,
-- publishing, approving or archiving permission for the post's audience.
create function app.can_view_post_row(p_status text, p_scope text, p_ids uuid[], p_visibility text, p_author uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_status = 'published' then
      app.can_read_addressed('feed.read', p_scope, p_ids)
      and (p_visibility = 'all_members' or app.is_leadership_for(p_scope, p_ids))
    else
      (p_author = (select auth.uid()) and app.is_active())
      or app.can_post('post.update', p_scope, p_ids)
      or app.can_post('post.publish', p_scope, p_ids)
      or app.can_post('post.approve', p_scope, p_ids)
      or app.can_post('post.archive', p_scope, p_ids)
  end
$$;

-- ---------------------------------------------------------------------------------------------
-- Table-reading helpers (plpgsql; bind lazily to the tables created in …100020)
-- ---------------------------------------------------------------------------------------------

-- Fingerprint of what the public news page shows: the six text fields, the audience and the request.
create function internal.post_fingerprint(p_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_text text;
begin
  select pg_catalog.concat_ws('|',
           coalesce(en.title, ''), coalesce(en.summary, ''), coalesce(en.body, ''),
           coalesce(bg.title, ''), coalesce(bg.summary, ''), coalesce(bg.body, ''),
           p.audience_scope, p.audience_visibility, pg_catalog.array_to_string(p.chapter_ids, ','),
           p.public_requested::text)
    into v_text
    from public.posts p
    left join public.post_translations en on en.post_id = p.id and en.locale = 'en'
    left join public.post_translations bg on bg.post_id = p.id and bg.locale = 'bg'
   where p.id = p_id;
  return pg_catalog.md5(coalesce(v_text, ''));
end $$;

-- Title as {en,bg} with each language falling back to the other (notifications and audit text).
create function internal.post_title(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return internal.post_field(p_id, 'title');
end $$;

-- Same fallback for any text field (summary for notifications).
create function internal.post_field(p_id uuid, p_field text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_en text;
  v_bg text;
begin
  select case p_field when 'title' then t.title when 'summary' then t.summary else t.body end into v_en
    from public.post_translations t where t.post_id = p_id and t.locale = 'en';
  select case p_field when 'title' then t.title when 'summary' then t.summary else t.body end into v_bg
    from public.post_translations t where t.post_id = p_id and t.locale = 'bg';
  return internal.loc(coalesce(nullif(v_en, ''), nullif(v_bg, ''), ''), coalesce(nullif(v_bg, ''), nullif(v_en, ''), ''));
end $$;

-- Recipients of a published post: active users who may read it (visibility honoured), and for chapter
-- and multi-chapter audiences only people local to the addressed chapters (home chapter, or a
-- chapter-level role there), not every national account that could technically read it.
create function internal.post_audience_recipients(p_id uuid) returns uuid[]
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
            or (case when v_org then internal.can_for(m.user_id, 'post.create', '{}'::jsonb, v_at)
                                  or internal.can_for(m.user_id, 'event.create', '{}'::jsonb, v_at)
                     else exists (select 1 from unnest(p.chapter_ids) c
                                   where internal.can_for(m.user_id, 'post.create', pg_catalog.jsonb_build_object('chapterId', c), v_at)
                                      or internal.can_for(m.user_id, 'event.create', pg_catalog.jsonb_build_object('chapterId', c), v_at)) end)));
end $$;

-- Reviewers of a submission: active holders of post.approve AND post.publish for the post's target,
-- preferring people with a chapter-level role in the addressed chapters.
create function internal.post_reviewers(p_id uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  p record;
  v_at timestamptz := internal.now();
  v_target jsonb;
  v_all uuid[];
  v_local uuid[];
begin
  select * into p from public.posts where id = p_id;
  if not found then
    return '{}'::uuid[];
  end if;
  v_target := internal.post_target(p.audience_scope, p.chapter_ids, p.chapter_id);
  select coalesce(array_agg(m.user_id order by m.user_id), '{}'::uuid[]) into v_all
    from public.members m
   where m.status = 'active'
     and internal.can_for(m.user_id, 'post.approve', v_target, v_at)
     and internal.can_for(m.user_id, 'post.publish', v_target, v_at);
  if p.audience_scope in ('national', 'europe') then
    return v_all;
  end if;
  select coalesce(array_agg(u order by u), '{}'::uuid[]) into v_local
    from unnest(v_all) u
   where exists (select 1 from public.role_assignments ra
                  where ra.user_id = u and ra.ended_at is null
                    and ra.scope_level in ('chapter', 'multi_chapter') and ra.chapter_ids && p.chapter_ids);
  return case when cardinality(v_local) > 0 then v_local else v_all end;
end $$;

-- Adults among the reviewers: the people who may sign a published post off for the public site.
create function internal.post_public_approvers(p_id uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(u order by u), '{}'::uuid[])
    from unnest(internal.post_reviewers(p_id)) u
   where internal.is_adult(u)
$$;

-- Counts for chapter_summaries (M3.7): posts addressing the chapter. No grant; windows use internal.now().
create function internal.post_counts(p_chapter uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return pg_catalog.jsonb_build_object(
    'published30d', (select count(*) from public.posts p
                      where p_chapter = any (p.chapter_ids) and p.status = 'published'
                        and p.published_at >= internal.now() - interval '30 days'),
    'submitted', (select count(*) from public.posts p where p_chapter = any (p.chapter_ids) and p.status = 'submitted'),
    'drafts', (select count(*) from public.posts p where p_chapter = any (p.chapter_ids) and p.status = 'draft'));
end $$;

-- ---------------------------------------------------------------------------------------------
-- The state machine
-- ---------------------------------------------------------------------------------------------

-- ANNOUNCEMENT_TRANSITIONS lives in public.post_transitions; an action from the wrong status is a
-- PT403 invalid_transition and changes nothing.
create function internal.post_check_transition(p_status text, p_action text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from text[];
begin
  select t.from_statuses into v_from from public.post_transitions t where t.action = p_action;
  if v_from is null or not (p_status = any (v_from)) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
end $$;

-- The actor may edit the post in its current status (canEditAnnouncement).
create function internal.post_can_edit(p_uid uuid, p_status text, p_target jsonb) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_at timestamptz := internal.now();
begin
  return case p_status
    when 'draft' then internal.can_for(p_uid, 'post.update', p_target, v_at) or internal.can_for(p_uid, 'post.publish', p_target, v_at)
    when 'submitted' then internal.can_for(p_uid, 'post.approve', p_target, v_at)
    when 'published' then internal.can_for(p_uid, 'post.publish', p_target, v_at)
    else false end;
end $$;

-- Public slug: the English title plus 6 hex digits of the id; set once.
create function internal.post_assign_slug(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_base text;
begin
  select pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.lower(coalesce(t.title, '')), '[^a-z0-9]+', '-', 'g'), '-')
    into v_base from public.post_translations t where t.post_id = p_id and t.locale = 'en';
  v_base := pg_catalog.btrim(pg_catalog.left(coalesce(v_base, ''), 60), '-');
  update public.posts
     set public_slug = case when v_base = '' then 'post' else v_base end || '-' || pg_catalog.left(pg_catalog.replace(p_id::text, '-', ''), 6)
   where id = p_id and public_slug is null;
end $$;

-- ---------------------------------------------------------------------------------------------
-- The DTO builder: exact keys of AnnouncementView (storagePath instead of src, see contracts/content.ts)
-- ---------------------------------------------------------------------------------------------
create function internal.post_json(p_id uuid, p_viewer uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  p record;
  v_at timestamptz := internal.now();
  v_target jsonb;
  v_manages boolean;
  v_state text;
  v_on_site boolean;
  v_mirror jsonb;
  v_state_out text;
  v_approver jsonb;
  v_translations jsonb;
  v_status jsonb;
begin
  select * into p from public.posts where id = p_id;
  if not found then
    return null;
  end if;
  v_target := internal.post_target(p.audience_scope, p.chapter_ids, p.chapter_id);
  v_manages := p.author_id = p_viewer
    or internal.post_can_edit(p_viewer, p.status, v_target)
    or internal.can_for(p_viewer, 'post.approve', v_target, v_at);
  v_state := case when not p.public_requested then 'off' when p.public_approved_by is not null then 'approved' else 'awaiting_adult' end;
  v_on_site := p.status = 'published' and v_state = 'approved';
  if v_manages then
    v_mirror := pg_catalog.jsonb_build_object('requested', p.public_requested,
      'approvedBy', p.public_approved_by, 'approvedAt', internal.iso(p.public_approved_at));
    v_state_out := v_state;
    v_approver := case when p.public_approved_by is null then null else internal.person_ref(p.public_approved_by) end;
  else
    v_mirror := pg_catalog.jsonb_build_object('requested', v_on_site, 'approvedBy', null, 'approvedAt', null);
    v_state_out := case when v_on_site then 'approved' else 'off' end;
    v_approver := null;
  end if;
  select coalesce(pg_catalog.jsonb_object_agg(t.locale, pg_catalog.jsonb_build_object('title', t.title, 'summary', t.summary, 'body', t.body)), '{}'::jsonb)
    into v_translations from public.post_translations t where t.post_id = p_id;
  v_status := pg_catalog.jsonb_build_object(
    'en', coalesce((select t.state from public.post_translations t where t.post_id = p_id and t.locale = 'en'), 'missing'),
    'bg', coalesce((select t.state from public.post_translations t where t.post_id = p_id and t.locale = 'bg'), 'missing'));
  return pg_catalog.jsonb_build_object(
    'id', p.id,
    'status', p.status,
    'audience', pg_catalog.jsonb_build_object('scope', p.audience_scope, 'chapterIds', pg_catalog.to_jsonb(p.chapter_ids), 'visibility', p.audience_visibility),
    'chapterId', p.chapter_id,
    'pinned', p.pinned,
    'translations', v_translations,
    'translationStatus', v_status,
    'authorId', p.author_id,
    'createdAt', internal.iso(p.created_at),
    'updatedAt', internal.iso(p.updated_at),
    'submittedAt', internal.iso(p.submitted_at),
    'publishedAt', internal.iso(p.published_at),
    'archivedAt', internal.iso(p.archived_at),
    'reviewerId', p.reviewer_id,
    'reviewNote', p.review_note,
    'attachments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'name', a.name, 'fileType', a.file_type, 'size', a.size_bytes, 'storagePath', a.storage_path) order by a.position)
        from public.post_attachments a where a.post_id = p_id), '[]'::jsonb),
    'relatedIds', coalesce((select pg_catalog.jsonb_agg(r.related_post_id order by r.position)
        from public.post_related r where r.post_id = p_id), '[]'::jsonb),
    'photos', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', ph.id, 'storagePath', ph.storage_path, 'width', ph.width, 'height', ph.height,
        'alt', internal.loc(ph.alt_en, ph.alt_bg)) order by ph.position)
        from public.post_photos ph where ph.post_id = p_id), '[]'::jsonb),
    'publicMirror', v_mirror,
    'author', internal.person_ref(p.author_id),
    'reviewer', case when p.reviewer_id is null then null else internal.person_ref(p.reviewer_id) end,
    'chapterName', (select internal.loc(c.name_en, c.name_bg) from public.chapters c where c.id = p.chapter_id),
    'isRead', exists (select 1 from public.post_reads r where r.post_id = p_id and r.user_id = p_viewer),
    'publicState', v_state_out,
    'publicApprover', v_approver,
    'canApprovePublic', p.status = 'published' and p.public_requested and p.public_approved_by is null
                        and internal.is_adult(p_viewer, v_at) and internal.can_for(p_viewer, 'post.approve', v_target, v_at));
end $$;

-- The stored post as a command input (re-validated before a submit or a publish).
create function internal.post_input(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  p record;
begin
  select * into p from public.posts where id = p_id;
  return pg_catalog.jsonb_build_object(
    'translations', coalesce((select pg_catalog.jsonb_object_agg(t.locale, pg_catalog.jsonb_build_object('title', t.title, 'summary', t.summary, 'body', t.body))
                                from public.post_translations t where t.post_id = p_id), '{}'::jsonb),
    'audience', pg_catalog.jsonb_build_object('scope', p.audience_scope, 'chapterIds', pg_catalog.to_jsonb(p.chapter_ids), 'visibility', p.audience_visibility),
    'pinned', p.pinned,
    'attachments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', a.id, 'name', a.name, 'fileType', a.file_type, 'size', a.size_bytes) order by a.position)
                               from public.post_attachments a where a.post_id = p_id), '[]'::jsonb),
    'relatedIds', coalesce((select pg_catalog.jsonb_agg(r.related_post_id order by r.position) from public.post_related r where r.post_id = p_id), '[]'::jsonb),
    'photos', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', ph.id, 'storagePath', ph.storage_path,
                          'width', ph.width, 'height', ph.height, 'alt', internal.loc(ph.alt_en, ph.alt_bg)) order by ph.position)
                          from public.post_photos ph where ph.post_id = p_id), '[]'::jsonb),
    'publicMirror', p.public_requested);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Grants: app helpers to authenticated (policies call them); internal helpers to nobody.
-- ---------------------------------------------------------------------------------------------
revoke all on function internal.is_adult(uuid, timestamptz), internal.public_signoff_by(uuid, uuid, boolean),
  internal.vmsg(text, jsonb), internal.post_target(text, uuid[], uuid), internal.member_name(uuid),
  internal.post_fingerprint(uuid), internal.post_title(uuid), internal.post_field(uuid, text),
  internal.post_audience_recipients(uuid), internal.post_reviewers(uuid), internal.post_public_approvers(uuid),
  internal.post_counts(uuid), internal.post_check_transition(text, text),
  internal.post_can_edit(uuid, text, jsonb), internal.post_assign_slug(uuid), internal.post_json(uuid, uuid),
  internal.post_input(uuid) from public, anon, authenticated;

revoke all on function app.can_post(text, text, uuid[]), app.can_view_post_row(text, text, uuid[], text, uuid) from public, anon;
grant execute on function app.can_post(text, text, uuid[]), app.can_view_post_row(text, text, uuid[], text, uuid) to authenticated;
