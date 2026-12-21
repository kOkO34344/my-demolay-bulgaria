-- Ritual upload rule in SQL (M4a.2, decision M2a 5): category rituals can be uploaded only by holders of
-- resource.upload at national scope. create_resource and update_resource are copied from
-- 20260101300050_resources_rpcs_write.sql and differ only in the marked gate lines.

create or replace function public.create_resource(p_upload_id uuid, p_input jsonb, p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz;
  v_replay boolean;
  v_up public.resource_uploads;
  v_in jsonb;
  v_obj jsonb;
  v_res public.resources;
  v_status jsonb;
  v_audience uuid[];
  v_title text;
  v_desc text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  -- replay: the upload is already consumed, so this runs before the upload lock
  v_replay := internal.audit_replay(v_uid, p_request_id, 'resource.created');
  if v_replay then
    select r.* into v_res from public.resources r
     where r.id::text = (select a.entity_id from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id);
    if not found or not app.can_obj('resource.upload', v_res.chapter_id) then
      perform internal.raise_not_found('dbCore.errors.notFound');
    end if;
    return internal.resource_dto(v_res);
  end if;
  -- ritual rule (owner decision, M2a 5): category rituals is a national upload only. The SQL twin of
  -- canUploadResource(subject, null). Raised before the reservation is claimed, so a refused call leaves it usable.
  if (p_input ->> 'category') = 'rituals' and not app.can_obj('resource.upload', null) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_at := internal.now();
  v_up := internal.resource_claim_upload(p_upload_id, v_uid);
  v_in := internal.resource_parse_input(p_input);
  if (v_in ->> 'hasChapterId')::boolean and (v_in ->> 'chapterId')::uuid is distinct from v_up.chapter_id then
    perform internal.resource_invalid('messages.validation.unknownChapter', 'chapterId');
  end if;
  v_obj := internal.resource_read_object(v_up.storage_path, v_up.file_type, v_up.declared_size);
  perform internal.resource_check_hints(v_in, v_up.file_name, v_up.file_type, (v_obj ->> 'size')::bigint);
  if not app.can_obj('resource.upload', v_up.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_status := internal.resource_translation_status(null,
    pg_catalog.jsonb_build_object('translations', pg_catalog.jsonb_build_object(
      'en', pg_catalog.jsonb_build_object('title', v_in ->> 'titleEn', 'description', v_in ->> 'descriptionEn'),
      'bg', pg_catalog.jsonb_build_object('title', v_in ->> 'titleBg', 'description', v_in ->> 'descriptionBg'))),
    app.can_obj('translation.review', v_up.chapter_id));
  insert into public.resources (
    id, title_en, title_bg, description_en, description_bg, translation_status_en, translation_status_bg,
    category, language, file_type, file_name, file_size, content_type, version, chapter_id, visibility, status,
    storage_bucket, storage_path, uploaded_by, created_at, updated_at)
  values (
    v_up.reserved_resource_id, v_in ->> 'titleEn', v_in ->> 'titleBg', v_in ->> 'descriptionEn', v_in ->> 'descriptionBg',
    v_status ->> 'en', v_status ->> 'bg',
    v_in ->> 'category', v_in ->> 'language', v_up.file_type, v_up.file_name, (v_obj ->> 'size')::bigint, v_obj ->> 'mimetype',
    v_in ->> 'version', v_up.chapter_id, v_in ->> 'visibility', 'active',
    'resources', v_up.storage_path, v_uid, v_at, v_at)
  returning * into v_res;
  insert into public.resource_download_counts (resource_id) values (v_res.id);
  update public.resource_uploads set consumed_at = v_at, resource_id = v_res.id where id = v_up.id;
  v_title := coalesce(nullif(v_res.title_en, ''), v_res.title_bg);
  perform internal.audit_append('resource.created', 'resource', v_res.id::text, v_res.chapter_id, null,
    'messages.audit.resourceCreated', pg_catalog.jsonb_build_object('title', v_title),
    pg_catalog.jsonb_build_object('category', v_res.category, 'language', v_res.language, 'version', v_res.version, 'status', v_res.status),
    null, false, p_request_id);
  -- audience: active members who can see the new row (set-based, per user); chapter rows go to that chapter's members
  select coalesce(pg_catalog.array_agg(m.user_id), '{}'::uuid[]) into v_audience
    from public.members m
   where m.status = 'active'
     and (v_res.chapter_id is null or m.chapter_id = v_res.chapter_id)
     and internal.resource_visible_to(m.user_id, v_res.chapter_id, v_res.status, v_res.category, v_res.visibility, v_at);
  v_desc := coalesce(nullif(v_res.description_en, ''), v_res.description_bg);
  perform internal.notify_users(v_audience, 'resources', 'messages.notifications.resourceAdded',
    pg_catalog.jsonb_build_object('title', v_title, 'description', v_desc),
    pg_catalog.jsonb_build_object('entityType', 'resource', 'entityId', v_res.id,
                                  'to', '/resources?q=' || internal.resource_url_q(v_title)),
    v_uid);
  return internal.resource_dto(v_res);
end $$;

create or replace function public.update_resource(p_id uuid, p_input jsonb, p_upload_id uuid default null, p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz;
  v_replay boolean;
  v_in jsonb;
  v_old public.resources;
  v_new public.resources;
  v_up public.resource_uploads;
  v_obj jsonb;
  v_chapter uuid;
  v_status jsonb;
  v_fields text[] := '{}';
  v_file_name text;
  v_file_type text;
  v_file_size bigint;
  v_content_type text;
  v_path text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'resource.updated');
  v_in := internal.resource_parse_input(p_input);
  select * into v_old from public.resources r where r.id = p_id for update;
  if not found or not internal.resource_visible_to(v_uid, v_old.chapter_id, v_old.status, v_old.category, v_old.visibility, internal.now()) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not app.can_obj('resource.update', v_old.chapter_id, v_old.uploaded_by) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.resource_dto(v_old);
  end if;
  -- ritual rule: moving a resource into rituals needs resource.upload at national scope (before any write)
  if (v_in ->> 'category') = 'rituals' and v_old.category <> 'rituals' and not app.can_obj('resource.upload', null) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_old.status = 'archived' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  v_at := internal.now();
  v_chapter := case when (v_in ->> 'hasChapterId')::boolean then (v_in ->> 'chapterId')::uuid else v_old.chapter_id end;
  if v_chapter is distinct from v_old.chapter_id then
    if v_chapter is not null and not exists (select 1 from public.chapters c where c.id = v_chapter) then
      perform internal.resource_invalid('messages.validation.unknownChapter', 'chapterId');
    end if;
    if not app.can_obj('resource.upload', v_chapter) then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
    end if;
    v_fields := pg_catalog.array_append(v_fields, 'chapterId');
  end if;
  v_file_name := v_old.file_name;
  v_file_type := v_old.file_type;
  v_file_size := v_old.file_size;
  v_content_type := v_old.content_type;
  v_path := v_old.storage_path;
  if p_upload_id is not null then
    if (v_in ->> 'version') = v_old.version then
      perform internal.resource_invalid('resourcesDb.errors.versionUnchanged', 'version');
    end if;
    v_up := internal.resource_claim_upload(p_upload_id, v_uid);
    if v_up.chapter_id is distinct from v_chapter then
      perform internal.resource_invalid('resourcesDb.errors.uploadChapterMismatch', 'chapterId');
    end if;
    v_obj := internal.resource_read_object(v_up.storage_path, v_up.file_type, v_up.declared_size);
    perform internal.resource_check_hints(v_in, v_up.file_name, v_up.file_type, (v_obj ->> 'size')::bigint);
    v_file_name := v_up.file_name;
    v_file_type := v_up.file_type;
    v_file_size := (v_obj ->> 'size')::bigint;
    v_content_type := v_obj ->> 'mimetype';
    v_path := v_up.storage_path;
    v_fields := pg_catalog.array_append(v_fields, 'file');
  end if;
  if (v_in ->> 'titleEn') <> v_old.title_en or (v_in ->> 'descriptionEn') <> v_old.description_en then
    v_fields := pg_catalog.array_append(v_fields, 'translations.en');
  end if;
  if (v_in ->> 'titleBg') <> v_old.title_bg or (v_in ->> 'descriptionBg') <> v_old.description_bg then
    v_fields := pg_catalog.array_append(v_fields, 'translations.bg');
  end if;
  if (v_in ->> 'category') <> v_old.category then v_fields := pg_catalog.array_append(v_fields, 'category'); end if;
  if (v_in ->> 'language') <> v_old.language then v_fields := pg_catalog.array_append(v_fields, 'language'); end if;
  if (v_in ->> 'visibility') <> v_old.visibility then v_fields := pg_catalog.array_append(v_fields, 'visibility'); end if;
  if (v_in ->> 'version') <> v_old.version then v_fields := pg_catalog.array_append(v_fields, 'version'); end if;
  v_status := internal.resource_translation_status(
    pg_catalog.jsonb_build_object(
      'translations', pg_catalog.jsonb_build_object(
        'en', pg_catalog.jsonb_build_object('title', v_old.title_en, 'description', v_old.description_en),
        'bg', pg_catalog.jsonb_build_object('title', v_old.title_bg, 'description', v_old.description_bg)),
      'translationStatus', pg_catalog.jsonb_build_object('en', v_old.translation_status_en, 'bg', v_old.translation_status_bg)),
    pg_catalog.jsonb_build_object('translations', pg_catalog.jsonb_build_object(
      'en', pg_catalog.jsonb_build_object('title', v_in ->> 'titleEn', 'description', v_in ->> 'descriptionEn'),
      'bg', pg_catalog.jsonb_build_object('title', v_in ->> 'titleBg', 'description', v_in ->> 'descriptionBg'))),
    app.can_obj('translation.review', v_chapter));
  update public.resources set
    title_en = v_in ->> 'titleEn', title_bg = v_in ->> 'titleBg',
    description_en = v_in ->> 'descriptionEn', description_bg = v_in ->> 'descriptionBg',
    translation_status_en = v_status ->> 'en', translation_status_bg = v_status ->> 'bg',
    category = v_in ->> 'category', language = v_in ->> 'language', visibility = v_in ->> 'visibility',
    version = v_in ->> 'version', chapter_id = v_chapter,
    file_name = v_file_name, file_type = v_file_type, file_size = v_file_size, content_type = v_content_type,
    storage_path = v_path, updated_at = v_at
   where id = p_id
  returning * into v_new;
  if v_up.id is not null then
    update public.resource_uploads set consumed_at = v_at, resource_id = v_new.id where id = v_up.id;
  end if;
  perform internal.audit_append('resource.updated', 'resource', v_new.id::text, v_new.chapter_id, null,
    'messages.audit.resourceUpdated', pg_catalog.jsonb_build_object('title', coalesce(nullif(v_new.title_en, ''), v_new.title_bg)),
    pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields), 'previousVersion', v_old.version),
    null, false, p_request_id);
  return internal.resource_dto(v_new);
end $$;

revoke all on function public.create_resource(uuid, jsonb, uuid), public.update_resource(uuid, jsonb, uuid, uuid)
  from public, anon;
grant execute on function public.create_resource(uuid, jsonb, uuid), public.update_resource(uuid, jsonb, uuid, uuid)
  to authenticated;
