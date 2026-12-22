-- Ritual rule, second half (M4a review fix): update_resource also needs resource.upload at national scope when
-- the stored resource is a ritual and the call brings a new upload (file swap) or changes its chapter. Before this,
-- only moving INTO rituals was gated, so a chapter uploader could replace the file of a ritual they could edit.
-- A new migration (band 91) because applied migrations are never edited (scripts/check-migrations.sh); the body is
-- 20260101910010's update_resource plus the marked gate. Signature, grants and security attributes are unchanged.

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
  -- ritual rule, second half: a file swap or a chapter change of a resource that is a ritual now needs
  -- resource.upload at national scope too, whatever category the edit ends with (before any write or claim)
  if v_old.category = 'rituals'
     and (p_upload_id is not null
          or ((v_in ->> 'hasChapterId')::boolean and (v_in ->> 'chapterId')::uuid is distinct from v_old.chapter_id))
     and not app.can_obj('resource.upload', null) then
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

revoke all on function public.update_resource(uuid, jsonb, uuid, uuid) from public, anon;
grant execute on function public.update_resource(uuid, jsonb, uuid, uuid) to authenticated;
