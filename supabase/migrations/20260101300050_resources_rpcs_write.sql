-- Resources: private helpers and the write RPCs (begin_resource_upload, create_resource, update_resource,
-- archive_resource, restore_resource). All RPCs are SECURITY DEFINER with an empty search_path, granted to
-- authenticated only, and follow the foundation RPC pattern (identity, replay, validate, load and lock,
-- authorize, state machine, write, audit, notify, return a freshly built DTO).
--
-- Item-private constants stay literals here: description 5000, file name 200, file size 500 MiB (524288000),
-- 20 open uploads per user, reservations valid for 1 hour. The title length is app.limit('LIMIT_TITLE').
--
-- File metadata (size, content type) is never taken from the client: it is read from storage.objects after
-- the upload, and the client's fileName, fileSize and fileType are hints that must agree or the call fails.

-- ---------------------------------------------------------------------------------------------
-- Private helpers (no grants: only definer code reaches them)
-- ---------------------------------------------------------------------------------------------
create function internal.resource_invalid(p_key text, p_field text) returns void
language plpgsql set search_path = '' as $$
begin
  perform internal.raise_validation(p_key, pg_catalog.jsonb_build_object(p_field, p_key));
end $$;

-- Port of the initial and edit rule of domain/rules/translations.ts for resources (title and description).
-- entity_old: {"translations":{en:{title,description},bg:{..}},"translationStatus":{en,bg}} or null;
-- entity_new: {"translations":{..}}. Returns {"en": state, "bg": state}.
create function internal.resource_translation_status(entity_old jsonb, entity_new jsonb, can_review boolean) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_loc text;
  v_old jsonb;
  v_new jsonb;
  v_prev text;
  v_state text;
  v_out jsonb := '{}'::jsonb;
begin
  foreach v_loc in array array['en', 'bg'] loop
    v_new := entity_new -> 'translations' -> v_loc;
    v_old := entity_old -> 'translations' -> v_loc;
    v_prev := entity_old -> 'translationStatus' ->> v_loc;
    if btrim(coalesce(v_new ->> 'title', '')) = '' or btrim(coalesce(v_new ->> 'description', '')) = '' then
      v_state := 'missing';
    elsif v_prev is not null and v_prev <> 'missing'
          and btrim(coalesce(v_old ->> 'title', '')) = btrim(coalesce(v_new ->> 'title', ''))
          and btrim(coalesce(v_old ->> 'description', '')) = btrim(coalesce(v_new ->> 'description', '')) then
      v_state := v_prev;
    elsif can_review then
      v_state := 'reviewed';
    else
      v_state := 'needs_review';
    end if;
    v_out := v_out || pg_catalog.jsonb_build_object(v_loc, v_state);
  end loop;
  return v_out;
end $$;

-- Which declared content types the bucket accepts per file type.
create function internal.resource_mime_ok(p_file_type text, p_mime text) returns boolean
language sql immutable set search_path = '' as $$
  select p_mime = any (case p_file_type
    when 'pdf' then array['application/pdf']
    when 'docx' then array['application/vnd.openxmlformats-officedocument.wordprocessingml.document']
    when 'xlsx' then array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
    when 'pptx' then array['application/vnd.openxmlformats-officedocument.presentationml.presentation']
    when 'png' then array['image/png']
    when 'jpg' then array['image/jpeg']
    when 'svg' then array['image/svg+xml']
    when 'zip' then array['application/zip', 'application/x-zip-compressed']
    when 'mp4' then array['video/mp4']
    when 'txt' then array['text/plain']
    else array[]::text[] end)
$$;

-- Percent-encodes a string for a query parameter (UTF-8 bytes outside the unreserved set).
create function internal.resource_url_q(p_text text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(pg_catalog.string_agg(
    case when c ~ '^[A-Za-z0-9._~-]$' then c
         else (select pg_catalog.string_agg('%' || pg_catalog.upper(pg_catalog.to_hex(pg_catalog.get_byte(b.bytes, i))), '' order by i)
                 from (select pg_catalog.convert_to(c, 'utf8') as bytes) b,
                      pg_catalog.generate_series(0, pg_catalog.octet_length(b.bytes) - 1) i) end, '' order by n), '')
    from pg_catalog.regexp_split_to_table(coalesce(p_text, ''), '') with ordinality t (c, n)
$$;

-- Validates a ResourceInput like resourceInputSchema (zod paths as field keys, i18n keys as messages) and
-- returns the normalized values. File fields are hints (nullable); chapterId is only reported when present.
create function internal.resource_parse_input(p_input jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := app.limit('LIMIT_TITLE');
  v_loc text;
  v_t jsonb;
  v_title text;
  v_desc text;
  v_titles jsonb := '{}'::jsonb;
  v_descs jsonb := '{}'::jsonb;
  v_text text;
  v_chapter uuid;
  v_has_chapter boolean;
  v_file_name text;
  v_file_type text;
  v_file_size bigint;
begin
  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.resource_invalid('dbCore.errors.invalidInput', 'input');
  end if;
  foreach v_loc in array array['en', 'bg'] loop
    v_t := p_input -> 'translations' -> v_loc;
    v_title := btrim(case when pg_catalog.jsonb_typeof(v_t -> 'title') = 'string' then v_t ->> 'title' else '' end);
    v_desc := btrim(case when pg_catalog.jsonb_typeof(v_t -> 'description') = 'string' then v_t ->> 'description' else '' end);
    if char_length(v_title) > v_limit then
      perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object(
        'translations.' || v_loc || '.title', pg_catalog.jsonb_build_object('count', v_limit)));
    end if;
    if char_length(v_desc) > 5000 then
      perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object(
        'translations.' || v_loc || '.description', pg_catalog.jsonb_build_object('count', 5000)));
    end if;
    v_titles := v_titles || pg_catalog.jsonb_build_object(v_loc, v_title);
    v_descs := v_descs || pg_catalog.jsonb_build_object(v_loc, v_desc);
  end loop;
  if (v_titles ->> 'en') = '' and (v_titles ->> 'bg') = '' then
    perform internal.resource_invalid('messages.validation.titleInOneLanguage', 'translations.en.title');
  end if;
  if (p_input ->> 'category') is null
     or not ((p_input ->> 'category') = any (array['new_members', 'meetings', 'events', 'policies', 'leadership', 'rituals', 'forms', 'branding'])) then
    perform internal.resource_invalid('validation.selectOption', 'category');
  end if;
  if (p_input ->> 'language') is null or not ((p_input ->> 'language') = any (array['en', 'bg', 'both'])) then
    perform internal.resource_invalid('validation.selectOption', 'language');
  end if;
  if (p_input ->> 'visibility') is null or not ((p_input ->> 'visibility') = any (array['all_members', 'leadership'])) then
    perform internal.resource_invalid('validation.selectOption', 'visibility');
  end if;
  v_text := btrim(coalesce(case when pg_catalog.jsonb_typeof(p_input -> 'version') = 'string' then p_input ->> 'version' end, ''));
  if v_text !~ '^\d{1,3}(\.\d{1,3}){0,2}$' then
    perform internal.resource_invalid('messages.validation.versionFormat', 'version');
  end if;
  v_has_chapter := p_input ? 'chapterId';
  if v_has_chapter and pg_catalog.jsonb_typeof(p_input -> 'chapterId') = 'string' then
    v_chapter := internal.try_uuid(p_input ->> 'chapterId');
    if v_chapter is null then
      perform internal.resource_invalid('messages.validation.unknownChapter', 'chapterId');
    end if;
  elsif v_has_chapter and pg_catalog.jsonb_typeof(p_input -> 'chapterId') <> 'null' then
    perform internal.resource_invalid('messages.validation.unknownChapter', 'chapterId');
  end if;
  -- hints
  if p_input ? 'fileName' then
    v_file_name := btrim(case when pg_catalog.jsonb_typeof(p_input -> 'fileName') = 'string' then p_input ->> 'fileName' else '' end);
    if char_length(v_file_name) not between 1 and 200 or v_file_name ~ '[/\\[:cntrl:]]' then
      perform internal.resource_invalid('resourcesDb.errors.fileNameInvalid', 'fileName');
    end if;
  end if;
  if p_input ? 'fileType' then
    v_file_type := p_input ->> 'fileType';
    if v_file_type is null or not (v_file_type = any (array['pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'svg', 'zip', 'mp4', 'txt'])) then
      perform internal.resource_invalid('validation.selectOption', 'fileType');
    end if;
  end if;
  if p_input ? 'fileSize' then
    if pg_catalog.jsonb_typeof(p_input -> 'fileSize') <> 'number' or (p_input ->> 'fileSize') !~ '^\d{1,12}$' then
      perform internal.resource_invalid('validation.invalidNumber', 'fileSize');
    end if;
    v_file_size := (p_input ->> 'fileSize')::bigint;
    if v_file_size < 1 or v_file_size > 524288000 then
      perform internal.resource_invalid('validation.invalidNumber', 'fileSize');
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'titleEn', v_titles ->> 'en', 'titleBg', v_titles ->> 'bg',
    'descriptionEn', v_descs ->> 'en', 'descriptionBg', v_descs ->> 'bg',
    'category', p_input ->> 'category', 'language', p_input ->> 'language', 'visibility', p_input ->> 'visibility',
    'version', v_text, 'hasChapterId', v_has_chapter, 'chapterId', v_chapter,
    'fileName', v_file_name, 'fileType', v_file_type, 'fileSize', v_file_size);
end $$;

-- Locks an upload reservation: it must belong to the caller, be unconsumed and under an hour old.
-- Anything else (including another user's upload) is a PT404.
create function internal.resource_claim_upload(p_upload_id uuid, p_uid uuid) returns public.resource_uploads
language plpgsql security definer set search_path = '' as $$
declare
  v public.resource_uploads;
begin
  select * into v from public.resource_uploads u where u.id = p_upload_id for update;
  if not found or v.uploaded_by <> p_uid or v.consumed_at is not null
     or v.created_at <= internal.now() - interval '1 hour' then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return v;
end $$;

-- Reads size and content type of the uploaded object from storage.objects and checks them against the
-- reservation. Returns {size, mimetype}; any problem is a PT422 on field fileSize.
create function internal.resource_read_object(p_path text, p_file_type text, p_declared bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_meta jsonb;
  v_size bigint;
  v_mime text;
begin
  select o.metadata into v_meta from storage.objects o where o.bucket_id = 'resources' and o.name = p_path;
  if not found then
    perform internal.resource_invalid('resourcesDb.errors.fileMissing', 'fileSize');
  end if;
  v_size := case when (v_meta ->> 'size') ~ '^\d{1,12}$' then (v_meta ->> 'size')::bigint end;
  v_mime := v_meta ->> 'mimetype';
  if v_size is null or v_size < 1 or v_size > 524288000 or v_size <> p_declared then
    perform internal.resource_invalid('resourcesDb.errors.fileSizeMismatch', 'fileSize');
  end if;
  if v_mime is null or not internal.resource_mime_ok(p_file_type, v_mime) then
    perform internal.resource_invalid('resourcesDb.errors.fileTypeMismatch', 'fileSize');
  end if;
  return pg_catalog.jsonb_build_object('size', v_size, 'mimetype', v_mime);
end $$;

-- The client's fileName, fileType and fileSize are hints: a disagreement with the verified values fails.
create function internal.resource_check_hints(p_parsed jsonb, p_file_name text, p_file_type text, p_size bigint) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if (p_parsed ->> 'fileName') is not null and (p_parsed ->> 'fileName') <> p_file_name then
    perform internal.resource_invalid('resourcesDb.errors.fileHintMismatch', 'fileName');
  end if;
  if (p_parsed ->> 'fileType') is not null and (p_parsed ->> 'fileType') <> p_file_type then
    perform internal.resource_invalid('resourcesDb.errors.fileHintMismatch', 'fileType');
  end if;
  if (p_parsed ->> 'fileSize') is not null and (p_parsed ->> 'fileSize')::bigint <> p_size then
    perform internal.resource_invalid('resourcesDb.errors.fileHintMismatch', 'fileSize');
  end if;
end $$;

-- The ResourceView DTO with an explicit key whitelist (never storage_bucket, storage_path, content_type
-- or checksum_sha256). A language whose title and description are both empty is omitted from translations.
create function internal.resource_dto(r public.resources) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', r.id,
    'translations',
      (case when r.title_en <> '' or r.description_en <> ''
            then pg_catalog.jsonb_build_object('en', pg_catalog.jsonb_build_object('title', r.title_en, 'description', r.description_en))
            else '{}'::jsonb end)
      || (case when r.title_bg <> '' or r.description_bg <> ''
               then pg_catalog.jsonb_build_object('bg', pg_catalog.jsonb_build_object('title', r.title_bg, 'description', r.description_bg))
               else '{}'::jsonb end),
    'translationStatus', pg_catalog.jsonb_build_object('en', r.translation_status_en, 'bg', r.translation_status_bg),
    'category', r.category,
    'language', r.language,
    'fileType', r.file_type,
    'fileName', r.file_name,
    'fileSize', r.file_size,
    'version', r.version,
    'chapterId', r.chapter_id,
    'visibility', r.visibility,
    'status', r.status,
    'uploadedBy', r.uploaded_by,
    'createdAt', internal.iso(r.created_at),
    'updatedAt', internal.iso(r.updated_at),
    'archivedAt', internal.iso(r.archived_at),
    'downloadCount', coalesce((select c.download_count from public.resource_download_counts c where c.resource_id = r.id), 0),
    'uploader', internal.person_ref(r.uploaded_by),
    'chapterName', (select internal.loc(ch.name_en, ch.name_bg) from public.chapters ch where ch.id = r.chapter_id))
$$;

revoke all on function internal.resource_invalid(text, text),
  internal.resource_translation_status(jsonb, jsonb, boolean), internal.resource_mime_ok(text, text),
  internal.resource_url_q(text), internal.resource_parse_input(jsonb),
  internal.resource_claim_upload(uuid, uuid), internal.resource_read_object(text, text, bigint),
  internal.resource_check_hints(jsonb, text, text, bigint), internal.resource_dto(public.resources)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- begin_resource_upload: reserves a server-generated path for one upload.
-- ---------------------------------------------------------------------------------------------
create function public.begin_resource_upload(p_chapter_id uuid, p_file_name text, p_file_type text, p_file_size bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_file_name, ''));
  v_rid uuid := pg_catalog.gen_random_uuid();
  v_upload uuid := pg_catalog.gen_random_uuid();
  v_path text;
  v_row public.resource_uploads;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if char_length(v_name) not between 1 and 200 or v_name ~ '[/\\[:cntrl:]]' then
    perform internal.resource_invalid('resourcesDb.errors.fileNameInvalid', 'fileName');
  end if;
  if p_file_type is null or not (p_file_type = any (array['pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'svg', 'zip', 'mp4', 'txt'])) then
    perform internal.resource_invalid('validation.selectOption', 'fileType');
  end if;
  if p_file_size is null or p_file_size < 1 or p_file_size > 524288000 then
    perform internal.resource_invalid('validation.invalidNumber', 'fileSize');
  end if;
  if p_chapter_id is not null and not exists (select 1 from public.chapters c where c.id = p_chapter_id) then
    perform internal.resource_invalid('messages.validation.unknownChapter', 'chapterId');
  end if;
  if not app.can_obj('resource.upload', p_chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  -- at most 20 open reservations per user (serialized per user)
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('resource_upload:' || v_uid::text, 0));
  if (select count(*) from public.resource_uploads u
       where u.uploaded_by = v_uid and u.consumed_at is null
         and u.created_at > internal.now() - interval '1 hour') >= 20 then
    perform internal.raise_conflict('resourcesDb.errors.uploadLimit');
  end if;
  v_path := case when p_chapter_id is null then 'national/' || v_rid::text
                 else 'chapter/' || p_chapter_id::text || '/' || v_rid::text end
            || '/' || v_upload::text || '.' || p_file_type;
  insert into public.resource_uploads (id, uploaded_by, chapter_id, reserved_resource_id, storage_path, file_name, file_type, declared_size)
  values (v_upload, v_uid, p_chapter_id, v_rid, v_path, v_name, p_file_type, p_file_size)
  returning * into v_row;
  return pg_catalog.jsonb_build_object(
    'uploadId', v_row.id, 'bucket', 'resources', 'path', v_row.storage_path,
    'expiresAt', internal.iso(v_row.created_at + interval '1 hour'));
end $$;

-- ---------------------------------------------------------------------------------------------
-- create_resource
-- ---------------------------------------------------------------------------------------------
create function public.create_resource(p_upload_id uuid, p_input jsonb, p_request_id uuid default null)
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

-- ---------------------------------------------------------------------------------------------
-- update_resource
-- ---------------------------------------------------------------------------------------------
create function public.update_resource(p_id uuid, p_input jsonb, p_upload_id uuid default null, p_request_id uuid default null)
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

-- ---------------------------------------------------------------------------------------------
-- archive_resource and restore_resource
-- ---------------------------------------------------------------------------------------------
create function public.archive_resource(p_id uuid, p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_row public.resources;
  v_at timestamptz;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'resource.archived');
  select * into v_row from public.resources r where r.id = p_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  -- a replay may follow the archive itself, so an archived row is visible to its archivers
  if not internal.resource_visible_to(v_uid, v_row.chapter_id, v_row.status, v_row.category, v_row.visibility, internal.now()) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not app.can_obj('resource.archive', v_row.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.resource_dto(v_row);
  end if;
  if v_row.status <> 'active' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  v_at := internal.now();
  update public.resources set status = 'archived', archived_at = v_at, updated_at = v_at where id = p_id returning * into v_row;
  perform internal.audit_append('resource.archived', 'resource', v_row.id::text, v_row.chapter_id, null,
    'messages.audit.resourceArchived', pg_catalog.jsonb_build_object('title', coalesce(nullif(v_row.title_en, ''), v_row.title_bg)),
    pg_catalog.jsonb_build_object('category', v_row.category, 'version', v_row.version),
    null, false, p_request_id);
  return internal.resource_dto(v_row);
end $$;

create function public.restore_resource(p_id uuid, p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_row public.resources;
  v_at timestamptz;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'resource.restored');
  select * into v_row from public.resources r where r.id = p_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not internal.resource_visible_to(v_uid, v_row.chapter_id, v_row.status, v_row.category, v_row.visibility, internal.now()) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not app.can_obj('resource.archive', v_row.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.resource_dto(v_row);
  end if;
  if v_row.status <> 'archived' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  v_at := internal.now();
  update public.resources set status = 'active', archived_at = null, updated_at = v_at where id = p_id returning * into v_row;
  perform internal.audit_append('resource.restored', 'resource', v_row.id::text, v_row.chapter_id, null,
    'messages.audit.resourceRestored', pg_catalog.jsonb_build_object('title', coalesce(nullif(v_row.title_en, ''), v_row.title_bg)),
    pg_catalog.jsonb_build_object('category', v_row.category, 'version', v_row.version),
    null, false, p_request_id);
  return internal.resource_dto(v_row);
end $$;

revoke all on function public.begin_resource_upload(uuid, text, text, bigint),
  public.create_resource(uuid, jsonb, uuid), public.update_resource(uuid, jsonb, uuid, uuid),
  public.archive_resource(uuid, uuid), public.restore_resource(uuid, uuid) from public, anon;
grant execute on function public.begin_resource_upload(uuid, text, text, bigint),
  public.create_resource(uuid, jsonb, uuid), public.update_resource(uuid, jsonb, uuid, uuid),
  public.archive_resource(uuid, uuid), public.restore_resource(uuid, uuid) to authenticated;
