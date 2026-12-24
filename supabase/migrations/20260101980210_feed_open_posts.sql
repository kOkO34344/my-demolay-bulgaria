-- M2i.6: who may see, edit and submit a post when members, advisors, seniors and parents hold post.update and
-- post.submit. An officer (an office holder: translation.create, see 20260101980200) keeps today's rights over every
-- draft of the audience; anyone else sees, edits and submits only the own posts. Approval, publishing, archiving and
-- the reviewers are untouched. Each object is the latest body, changed only where the comment says.
-- Band-order trap: M2e to M2h must not replace any of these objects from an older body.

create or replace function app.can_view_post_row(p_status text, p_scope text, p_ids uuid[], p_visibility text, p_author uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_status = 'published' then
      app.can_read_addressed('feed.read', p_scope, p_ids)
      and (p_visibility = 'all_members' or app.is_leadership_for(p_scope, p_ids))
    else
      (p_author = (select auth.uid()) and app.is_active())
      -- M2i.6: an update right alone no longer shows other people's drafts; an office holder still sees them
      or (app.can_post('post.update', p_scope, p_ids) and app.can_post('translation.create', p_scope, p_ids))
      or app.can_post('post.publish', p_scope, p_ids)
      or app.can_post('post.approve', p_scope, p_ids)
      or app.can_post('post.archive', p_scope, p_ids)
  end
$$;

create function internal.post_can_edit(p_uid uuid, p_status text, p_target jsonb, p_author uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_at timestamptz := internal.now();
begin
  return case p_status
    -- M2i.6: an officer edits any draft of the audience, a member only the own
    when 'draft' then (internal.can_for(p_uid, 'post.update', p_target, v_at)
                       and (p_author = p_uid or internal.can_for(p_uid, 'translation.create', p_target, v_at)))
                   or internal.can_for(p_uid, 'post.publish', p_target, v_at)
    when 'submitted' then internal.can_for(p_uid, 'post.approve', p_target, v_at)
    when 'published' then internal.can_for(p_uid, 'post.publish', p_target, v_at)
    else false end;
end $$;

revoke all on function internal.post_can_edit(uuid, text, jsonb, uuid) from public, anon, authenticated;

create or replace function internal.post_json(p_id uuid, p_viewer uuid) returns jsonb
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
    or internal.post_can_edit(p_viewer, p.status, v_target, p.author_id)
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

create or replace function public.update_post(p_id uuid, p_input jsonb, p_expected_updated_at timestamptz default null, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_post public.posts%rowtype;
  v_replay boolean;
  v_scope text;
  v_vis text;
  v_ids uuid[];
  v_chapter uuid;
  v_target jsonb;
  v_pinned boolean;
  v_req boolean;
  v_fp text;
  v_before jsonb;
  v_after jsonb;
  v_fields text[] := '{}';
  v_k text;
  v_signer uuid;
  v_prev_state text;
  v_now_state text;
  v_row public.posts%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.updated');
  v_post := internal.post_load(p_id);
  if v_post.status = 'archived' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  if not internal.post_can_edit(v_uid, v_post.status, internal.post_target(v_post.audience_scope, v_post.chapter_ids, v_post.chapter_id), v_post.author_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  -- finding C3: last write wins is not allowed; the caller names the version it edited
  if p_expected_updated_at is not null
     and pg_catalog.date_trunc('milliseconds', v_post.updated_at) <> pg_catalog.date_trunc('milliseconds', p_expected_updated_at) then
    perform internal.raise_conflict('postsDb.errors.stale');
  end if;
  perform internal.post_validate(p_input, v_post.status <> 'draft', p_id, true);
  v_scope := p_input -> 'audience' ->> 'scope';
  v_vis := p_input -> 'audience' ->> 'visibility';
  v_ids := internal.post_audience_ids(p_input);
  v_chapter := case when v_scope = 'chapter' then v_ids[1] end;
  v_pinned := coalesce((p_input ->> 'pinned')::boolean, false);
  v_req := coalesce((p_input ->> 'publicMirror')::boolean, false);
  if (v_scope, v_vis, v_ids) is distinct from (v_post.audience_scope, v_post.audience_visibility, v_post.chapter_ids)
     and not app.can_post('post.create', v_scope, v_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_pinned is distinct from v_post.pinned and not app.can_post('post.publish', v_scope, v_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_target := internal.post_target(v_scope, v_ids, v_chapter);
  v_fp := internal.post_fingerprint(p_id);
  v_before := internal.post_input(p_id);
  v_prev_state := case when not v_post.public_requested then 'off' when v_post.public_approved_by is not null then 'approved' else 'awaiting_adult' end;

  update public.posts
     set audience_scope = v_scope, audience_visibility = v_vis, chapter_ids = v_ids, chapter_id = v_chapter,
         pinned = v_pinned, public_requested = v_req,
         public_approved_by = case when v_req then public_approved_by else null end,
         public_approved_at = case when v_req then public_approved_at else null end,
         updated_at = v_at
   where id = p_id;
  perform internal.post_write_children(p_id, p_input, v_uid, internal.can_for(v_uid, 'translation.review', v_target, v_at));

  -- a change to what the public page shows needs a fresh sign-off (an adult's, for a younger author)
  if v_post.status = 'published' and internal.post_fingerprint(p_id) <> v_fp then
    v_signer := case when v_req then internal.public_signoff_by(v_uid, v_post.author_id, app.can_post('post.approve', v_scope, v_ids)) end;
    update public.posts
       set public_approved_by = v_signer, public_approved_at = case when v_signer is null then null else v_at end
     where id = p_id;
    if v_signer is not null then
      perform internal.post_assign_slug(p_id);
    end if;
  end if;

  v_after := internal.post_input(p_id);
  foreach v_k in array array['audience', 'pinned', 'attachments', 'relatedIds', 'photos', 'publicMirror'] loop
    if v_before -> v_k is distinct from v_after -> v_k then
      v_fields := v_fields || v_k;
    end if;
  end loop;
  foreach v_k in array array['en', 'bg'] loop
    if v_before -> 'translations' -> v_k is distinct from v_after -> 'translations' -> v_k then
      v_fields := v_fields || ('translations.' || v_k);
    end if;
  end loop;

  select * into v_row from public.posts where id = p_id;
  perform internal.audit_append('post.updated', 'announcement', p_id::text, v_chapter, null, 'messages.audit.postUpdated',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id)),
    pg_catalog.jsonb_build_object('status', v_row.status, 'audience', v_scope, 'fields', pg_catalog.to_jsonb(v_fields)),
    null, false, p_request_id);

  v_now_state := case when not v_row.public_requested then 'off' when v_row.public_approved_by is not null then 'approved' else 'awaiting_adult' end;
  if v_row.status = 'published' and v_now_state = 'awaiting_adult' and v_prev_state <> 'awaiting_adult' then
    perform internal.notify_users(internal.post_public_approvers(p_id), 'approvals', 'messages.notifications.postPublicSignOff',
      pg_catalog.jsonb_build_object('title', internal.post_title(p_id), 'author', internal.member_name(v_row.author_id)),
      pg_catalog.jsonb_build_object('to', '/content/' || p_id::text || '/edit', 'entityType', 'announcement', 'entityId', p_id),
      v_uid);
  end if;
  return internal.post_json(p_id, v_uid);
end $$;

create or replace function app.post_storage_can(p_name text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_post_id uuid := internal.try_uuid(pg_catalog.split_part(p_name, '/', 1));
  v_post public.posts%rowtype;
  v_target jsonb;
  v_can_edit boolean;
begin
  if v_uid is null or v_post_id is null or not app.is_active() then
    return false;
  end if;
  select * into v_post from public.posts where id = v_post_id;
  if not found then
    return false;
  end if;
  v_target := internal.post_target(v_post.audience_scope, v_post.chapter_ids, v_post.chapter_id);
  v_can_edit := internal.post_can_edit(v_uid, v_post.status, v_target, v_post.author_id);
  if p_write then
    return v_post.status <> 'archived' and v_can_edit
       and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$';
  end if;
  return v_can_edit
     or (exists (select 1 from public.post_photos ph where ph.post_id = v_post_id and ph.storage_path = p_name)
         and app.can_view_post_row(v_post.status, v_post.audience_scope, v_post.chapter_ids, v_post.audience_visibility, v_post.author_id));
end $$;

drop function internal.post_can_edit(uuid, text, jsonb);

create or replace function public.submit_post(p_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_post public.posts%rowtype;
  v_replay boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.submitted');
  v_post := internal.post_load(p_id);
  -- M2i.6: an officer submits any draft of the audience, a member only the own
  if not app.can_post('post.submit', v_post.audience_scope, v_post.chapter_ids)
     or (v_post.author_id <> v_uid and not app.can_post('translation.create', v_post.audience_scope, v_post.chapter_ids)) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  perform internal.post_check_transition(v_post.status, 'submit');
  perform internal.post_validate(internal.post_input(p_id), true, p_id, false);
  update public.posts set status = 'submitted', submitted_at = v_at, review_note = null, updated_at = v_at where id = p_id;
  perform internal.audit_append('post.submitted', 'announcement', p_id::text, v_post.chapter_id, null, 'messages.audit.postSubmitted',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id)),
    pg_catalog.jsonb_build_object('status', 'submitted', 'audience', v_post.audience_scope), null, false, p_request_id);
  perform internal.notify_users(internal.post_reviewers(p_id), 'approvals', 'messages.notifications.postSubmitted',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id), 'author', internal.member_name(v_post.author_id)),
    pg_catalog.jsonb_build_object('to', '/content/' || p_id::text || '/edit', 'entityType', 'announcement', 'entityId', p_id),
    v_uid);
  return internal.post_json(p_id, v_uid);
end $$;
