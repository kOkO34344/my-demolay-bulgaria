-- Content (M3.1), workflow RPCs: submit, withdraw, publish, return, archive, restore, approve for the
-- public site. Each one: identity and idempotency, lock-then-check (finding C1), authorize with
-- permissions (never role names), the transition table (public.post_transitions), write, audit in the
-- same transaction, notify, return a freshly built DTO. A denied or invalid action changes nothing:
-- no status, no audit row, no notification.

-- ---------------------------------------------------------------------------------------------
-- submit_post: draft -> submitted
-- ---------------------------------------------------------------------------------------------
create function public.submit_post(p_id uuid, p_request_id uuid default null) returns jsonb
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
  if not app.can_post('post.submit', v_post.audience_scope, v_post.chapter_ids) then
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

-- ---------------------------------------------------------------------------------------------
-- withdraw_post: submitted -> draft, by the author only
-- ---------------------------------------------------------------------------------------------
create function public.withdraw_post(p_id uuid, p_request_id uuid default null) returns jsonb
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
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.withdrawn');
  v_post := internal.post_load(p_id);
  if v_post.author_id <> v_uid or not app.can_post('post.submit', v_post.audience_scope, v_post.chapter_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  perform internal.post_check_transition(v_post.status, 'withdraw');
  update public.posts
     set status = 'draft', submitted_at = null, public_approved_by = null, public_approved_at = null, updated_at = v_at
   where id = p_id;
  perform internal.audit_append('post.withdrawn', 'announcement', p_id::text, v_post.chapter_id, null, 'messages.audit.postWithdrawn',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id)),
    pg_catalog.jsonb_build_object('status', 'draft', 'audience', v_post.audience_scope), null, false, p_request_id);
  return internal.post_json(p_id, v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- publish_post: draft -> published (post.publish) or submitted -> published (post.publish AND post.approve)
-- ---------------------------------------------------------------------------------------------
create function public.publish_post(p_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_post public.posts%rowtype;
  v_replay boolean;
  v_signer uuid;
  v_link jsonb;
  v_audience uuid[];
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.published');
  v_post := internal.post_load(p_id);
  if not app.can_post('post.publish', v_post.audience_scope, v_post.chapter_ids)
     or (v_post.status = 'submitted' and not app.can_post('post.approve', v_post.audience_scope, v_post.chapter_ids)) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  perform internal.post_check_transition(v_post.status, 'publish');
  perform internal.post_validate(internal.post_input(p_id), true, p_id, false);
  v_signer := case when v_post.public_requested
                   then internal.public_signoff_by(v_uid, v_post.author_id, app.can_post('post.approve', v_post.audience_scope, v_post.chapter_ids)) end;
  update public.posts
     set status = 'published', published_at = v_at, archived_at = null, reviewer_id = v_uid, review_note = null,
         public_approved_by = v_signer, public_approved_at = case when v_signer is null then null else v_at end,
         updated_at = v_at
   where id = p_id;
  if v_signer is not null then
    perform internal.post_assign_slug(p_id);
  end if;
  perform internal.audit_append('post.published', 'announcement', p_id::text, v_post.chapter_id, null, 'messages.audit.postPublished',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id)),
    pg_catalog.jsonb_build_object('status', 'published', 'audience', v_post.audience_scope), null, false, p_request_id);
  v_link := pg_catalog.jsonb_build_object('to', '/news/' || p_id::text, 'entityType', 'announcement', 'entityId', p_id);
  select coalesce(array_agg(u), '{}'::uuid[]) into v_audience from unnest(internal.post_audience_recipients(p_id)) u where u <> v_post.author_id;
  perform internal.notify_users(v_audience, 'announcements', 'messages.notifications.postPublished',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id), 'summary', internal.post_field(p_id, 'summary')), v_link, v_uid);
  if v_post.author_id <> v_uid then
    perform internal.notify_users(array[v_post.author_id], 'approvals', 'messages.notifications.postPublishedAuthor',
      pg_catalog.jsonb_build_object('title', internal.post_title(p_id)), v_link, v_uid);
  end if;
  if v_post.public_requested and v_signer is null then
    perform internal.notify_users(internal.post_public_approvers(p_id), 'approvals', 'messages.notifications.postPublicSignOff',
      pg_catalog.jsonb_build_object('title', internal.post_title(p_id), 'author', internal.member_name(v_post.author_id)),
      pg_catalog.jsonb_build_object('to', '/content/' || p_id::text || '/edit', 'entityType', 'announcement', 'entityId', p_id), v_uid);
  end if;
  return internal.post_json(p_id, v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- return_post: submitted -> draft with a reviewer note
-- ---------------------------------------------------------------------------------------------
create function public.return_post(p_id uuid, p_note text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_post public.posts%rowtype;
  v_replay boolean;
  v_note text := pg_catalog.btrim(coalesce(p_note, ''));
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.returned');
  if v_note = '' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('note', 'validation.required'));
  elsif pg_catalog.char_length(v_note) > app.limit('LIMIT_NOTE') then
    perform internal.raise_validation('dbCore.errors.invalidInput',
      pg_catalog.jsonb_build_object('note', internal.vmsg('validation.tooLong', pg_catalog.jsonb_build_object('count', app.limit('LIMIT_NOTE')))));
  end if;
  v_post := internal.post_load(p_id);
  if not app.can_post('post.approve', v_post.audience_scope, v_post.chapter_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  perform internal.post_check_transition(v_post.status, 'return_to_draft');
  update public.posts
     set status = 'draft', reviewer_id = v_uid, review_note = v_note,
         public_approved_by = null, public_approved_at = null, updated_at = v_at
   where id = p_id;
  perform internal.audit_append('post.returned', 'announcement', p_id::text, v_post.chapter_id, null, 'messages.audit.postReturned',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id), 'note', v_note),
    pg_catalog.jsonb_build_object('status', 'draft', 'audience', v_post.audience_scope), null, false, p_request_id);
  perform internal.notify_users(array[v_post.author_id], 'approvals', 'messages.notifications.postReturned',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id), 'reviewer', internal.member_name(v_uid), 'note', v_note),
    pg_catalog.jsonb_build_object('to', '/content/' || p_id::text || '/edit', 'entityType', 'announcement', 'entityId', p_id), v_uid);
  return internal.post_json(p_id, v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- archive_post: published -> archived (leaves the public mirror at once)
-- ---------------------------------------------------------------------------------------------
create function public.archive_post(p_id uuid, p_request_id uuid default null) returns jsonb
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
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.archived');
  v_post := internal.post_load(p_id);
  if not app.can_post('post.archive', v_post.audience_scope, v_post.chapter_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  perform internal.post_check_transition(v_post.status, 'archive');
  update public.posts
     set status = 'archived', archived_at = v_at, pinned = false,
         public_approved_by = null, public_approved_at = null, updated_at = v_at
   where id = p_id;
  perform internal.audit_append('post.archived', 'announcement', p_id::text, v_post.chapter_id, null, 'messages.audit.postArchived',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id)),
    pg_catalog.jsonb_build_object('status', 'archived', 'audience', v_post.audience_scope), null, false, p_request_id);
  return internal.post_json(p_id, v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- restore_post: archived -> draft (keeps the request for the public site, drops everything else)
-- ---------------------------------------------------------------------------------------------
create function public.restore_post(p_id uuid, p_request_id uuid default null) returns jsonb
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
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.restored');
  v_post := internal.post_load(p_id);
  if not app.can_post('post.archive', v_post.audience_scope, v_post.chapter_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  perform internal.post_check_transition(v_post.status, 'restore');
  update public.posts
     set status = 'draft', published_at = null, archived_at = null, submitted_at = null, review_note = null,
         public_approved_by = null, public_approved_at = null, updated_at = v_at
   where id = p_id;
  perform internal.audit_append('post.restored', 'announcement', p_id::text, v_post.chapter_id, null, 'messages.audit.postRestored',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id)),
    pg_catalog.jsonb_build_object('status', 'draft', 'audience', v_post.audience_scope), null, false, p_request_id);
  return internal.post_json(p_id, v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- approve_post_public: an adult holding post.approve signs a published, requested post off
-- ---------------------------------------------------------------------------------------------
create function public.approve_post_public(p_id uuid, p_request_id uuid default null) returns jsonb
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
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.public_approved');
  v_post := internal.post_load(p_id);
  if not internal.is_adult(v_uid, v_at) or not app.can_post('post.approve', v_post.audience_scope, v_post.chapter_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  if v_post.status <> 'published' or not v_post.public_requested or v_post.public_approved_by is not null then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  update public.posts set public_approved_by = v_uid, public_approved_at = v_at, updated_at = v_at where id = p_id;
  perform internal.post_assign_slug(p_id);
  perform internal.audit_append('post.public_approved', 'announcement', p_id::text, v_post.chapter_id, null, 'messages.audit.postPublicApproved',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id)),
    pg_catalog.jsonb_build_object('status', 'published', 'audience', v_post.audience_scope), null, false, p_request_id);
  if v_post.author_id <> v_uid then
    perform internal.notify_users(array[v_post.author_id], 'approvals', 'messages.notifications.postPublicApproved',
      pg_catalog.jsonb_build_object('title', internal.post_title(p_id), 'approver', internal.member_name(v_uid)),
      pg_catalog.jsonb_build_object('to', '/news/' || p_id::text, 'entityType', 'announcement', 'entityId', p_id), v_uid);
  end if;
  return internal.post_json(p_id, v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- mark_post_read: not audited, naturally idempotent. A post the caller cannot see is PT404; a visible
-- post that is not published is a no-op.
-- ---------------------------------------------------------------------------------------------
create function public.mark_post_read(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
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
  if v_post.status = 'published' then
    insert into public.post_reads (post_id, user_id, read_at) values (p_id, v_uid, internal.now())
    on conflict (post_id, user_id) do nothing;
  end if;
end $$;

revoke all on function public.submit_post(uuid, uuid), public.withdraw_post(uuid, uuid), public.publish_post(uuid, uuid),
  public.return_post(uuid, text, uuid), public.archive_post(uuid, uuid), public.restore_post(uuid, uuid),
  public.approve_post_public(uuid, uuid), public.mark_post_read(uuid) from public, anon;
grant execute on function public.submit_post(uuid, uuid), public.withdraw_post(uuid, uuid), public.publish_post(uuid, uuid),
  public.return_post(uuid, text, uuid), public.archive_post(uuid, uuid), public.restore_post(uuid, uuid),
  public.approve_post_public(uuid, uuid), public.mark_post_read(uuid) to authenticated;
