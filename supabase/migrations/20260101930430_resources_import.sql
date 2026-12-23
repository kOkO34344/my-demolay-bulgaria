-- Library import (sysadmin script scripts/library-import): documents of the old library come into the resource library.
--
--  * public.resources gains import_key (unique, null for resources made in the app). It makes the import idempotent.
--  * public.service_resource_import(p, p_actor): the one door for the script. Service role only; the actor must hold
--    system.manage. It upserts up to 25 resources per call by import_key. The file is already in the private
--    'resources' bucket (the script uploads it first); size and content type are read back from storage.objects with the
--    same helper create_resource uses, never taken from the payload. Titles, lengths, category, language, visibility and
--    version go through internal.resource_parse_input, the same validation as the app. Each created or changed resource
--    gets one resource.imported audit row (the commit-time guard of public.resources asks for one); an unchanged resource
--    writes nothing. No notification is sent: a bulk import must not ping every member.
--  * Imported resources are national (chapter_id null). Rules kept in SQL: the ritual category is PDF only (the download
--    function watermarks PDFs only); the object path is national/<id>/<sha16>.<ext>, the shape of begin_resource_upload,
--    so changed bytes mean a new path (objects are never overwritten in place).
--
-- Payload: { resources: [ { id, importKey, titleBg?, titleEn?, descriptionBg?, descriptionEn?, category,
--   language, visibility, version, fileName, fileType, fileSize, checksum, path } ] }

alter table public.resources
  add column import_key text unique check (import_key is null or char_length(import_key) between 1 and 200);
comment on column public.resources.import_key is 'Key of the row in the library import (null for resources created in the app). Makes the import idempotent. Never granted to authenticated.';

insert into app.audit_actions (code) values ('resource.imported') on conflict do nothing;
-- Append to the list the earlier migration registered: register_require_audit would replace it.
update internal.require_audit_registry set allowed_actions = allowed_actions || array['resource.imported']
 where table_name = 'public.resources'::regclass and not ('resource.imported' = any (allowed_actions));

create function public.service_resource_import(p jsonb, p_actor uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_items jsonb;
  v_n int;
  v_i int;
  e jsonb;
  v_created int := 0;
  v_updated int := 0;
  v_unchanged int := 0;
  v_id uuid;
  v_key text;
  v_chapter uuid := null;   -- imported resources are national
  v_in jsonb;
  v_obj jsonb;
  v_sum text;
  v_path text;
  v_status jsonb;
  v_old public.resources%rowtype;
  v_new public.resources%rowtype;
  v_at timestamptz;
  v_prefix text;
begin
  if not internal.people_actor_ok(p_actor, 'system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_items := p -> 'resources';
  if v_items is null or pg_catalog.jsonb_typeof(v_items) <> 'array' or pg_catalog.jsonb_array_length(v_items) > 25 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('resources', 'array'));
  end if;
  v_n := pg_catalog.jsonb_array_length(v_items);
  v_at := internal.now();

  for v_i in 0 .. v_n - 1 loop
    e := v_items -> v_i;
    v_key := pg_catalog.btrim(coalesce(e ->> 'importKey', ''));
    v_id := internal.try_uuid(e ->> 'id');
    v_sum := pg_catalog.lower(coalesce(e ->> 'checksum', ''));
    v_path := coalesce(e ->> 'path', '');
    if v_key = '' or char_length(v_key) > 200 or v_id is null or v_sum !~ '^[0-9a-f]{64}$' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i));
    end if;

    -- the app's own validation (titles, lengths, category, language, visibility, version, file hints)
    v_in := internal.resource_parse_input(pg_catalog.jsonb_build_object(
      'translations', pg_catalog.jsonb_build_object(
        'en', pg_catalog.jsonb_build_object('title', coalesce(e ->> 'titleEn', ''), 'description', coalesce(e ->> 'descriptionEn', '')),
        'bg', pg_catalog.jsonb_build_object('title', coalesce(e ->> 'titleBg', ''), 'description', coalesce(e ->> 'descriptionBg', ''))),
      'category', e -> 'category', 'language', e -> 'language', 'visibility', e -> 'visibility', 'version', e -> 'version',
      'fileName', e -> 'fileName', 'fileType', e -> 'fileType', 'fileSize', e -> 'fileSize'));
    if (v_in ->> 'fileName') is null or (v_in ->> 'fileType') is null or (v_in ->> 'fileSize') is null then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i, 'field', 'file'));
    end if;
    -- ritual rule: PDF only (the download function watermarks PDFs)
    if (v_in ->> 'category') = 'rituals' and (v_in ->> 'fileType') <> 'pdf' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i, 'field', 'category'));
    end if;
    -- path shape: national/<id>/<sha16>.<ext>
    v_prefix := 'national/' || v_id::text || '/';
    if v_path <> v_prefix || pg_catalog.left(v_sum, 16) || '.' || (v_in ->> 'fileType') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i, 'field', 'path'));
    end if;
    -- size and content type come from the stored object
    v_obj := internal.resource_read_object(v_path, v_in ->> 'fileType', (v_in ->> 'fileSize')::bigint);

    select * into v_old from public.resources r where r.import_key = v_key;
    if not found then
      if exists (select 1 from public.resources r where r.id = v_id) or exists (select 1 from public.resources r where r.storage_path = v_path) then
        perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i, 'field', 'id'));
      end if;
      v_status := internal.resource_translation_status(null,
        pg_catalog.jsonb_build_object('translations', pg_catalog.jsonb_build_object(
          'en', pg_catalog.jsonb_build_object('title', v_in ->> 'titleEn', 'description', v_in ->> 'descriptionEn'),
          'bg', pg_catalog.jsonb_build_object('title', v_in ->> 'titleBg', 'description', v_in ->> 'descriptionBg'))), false);
      insert into public.resources (
        id, title_en, title_bg, description_en, description_bg, translation_status_en, translation_status_bg,
        category, language, file_type, file_name, file_size, content_type, checksum_sha256, version, chapter_id, visibility,
        status, storage_bucket, storage_path, uploaded_by, created_at, updated_at, import_key)
      values (
        v_id, v_in ->> 'titleEn', v_in ->> 'titleBg', v_in ->> 'descriptionEn', v_in ->> 'descriptionBg',
        v_status ->> 'en', v_status ->> 'bg',
        v_in ->> 'category', v_in ->> 'language', v_in ->> 'fileType', v_in ->> 'fileName', (v_obj ->> 'size')::bigint,
        v_obj ->> 'mimetype', v_sum, v_in ->> 'version', v_chapter, v_in ->> 'visibility',
        'active', 'resources', v_path, p_actor, v_at, v_at, v_key)
      returning * into v_new;
      insert into public.resource_download_counts (resource_id) values (v_new.id);
      v_created := v_created + 1;
      perform internal.audit_append('resource.imported', 'resource', v_new.id::text, v_new.chapter_id, null, 'resourcesDb.audit.imported',
        pg_catalog.jsonb_build_object('title', coalesce(nullif(v_new.title_en, ''), v_new.title_bg)),
        pg_catalog.jsonb_build_object('category', v_new.category, 'language', v_new.language, 'version', v_new.version, 'created', true),
        p_actor, false, null);
    else
      if (v_old.title_en, v_old.title_bg, v_old.description_en, v_old.description_bg, v_old.category, v_old.language, v_old.visibility,
          v_old.version, v_old.chapter_id, v_old.file_type, v_old.file_name, v_old.file_size, v_old.checksum_sha256, v_old.storage_path)
         is not distinct from (v_in ->> 'titleEn', v_in ->> 'titleBg', v_in ->> 'descriptionEn', v_in ->> 'descriptionBg', v_in ->> 'category',
          v_in ->> 'language', v_in ->> 'visibility', v_in ->> 'version', v_chapter, v_in ->> 'fileType', v_in ->> 'fileName',
          (v_obj ->> 'size')::bigint, v_sum, v_path) then
        v_unchanged := v_unchanged + 1;
      else
        v_status := internal.resource_translation_status(
          pg_catalog.jsonb_build_object(
            'translations', pg_catalog.jsonb_build_object(
              'en', pg_catalog.jsonb_build_object('title', v_old.title_en, 'description', v_old.description_en),
              'bg', pg_catalog.jsonb_build_object('title', v_old.title_bg, 'description', v_old.description_bg)),
            'translationStatus', pg_catalog.jsonb_build_object('en', v_old.translation_status_en, 'bg', v_old.translation_status_bg)),
          pg_catalog.jsonb_build_object('translations', pg_catalog.jsonb_build_object(
            'en', pg_catalog.jsonb_build_object('title', v_in ->> 'titleEn', 'description', v_in ->> 'descriptionEn'),
            'bg', pg_catalog.jsonb_build_object('title', v_in ->> 'titleBg', 'description', v_in ->> 'descriptionBg'))),
          false);
        update public.resources set
          title_en = v_in ->> 'titleEn', title_bg = v_in ->> 'titleBg',
          description_en = v_in ->> 'descriptionEn', description_bg = v_in ->> 'descriptionBg',
          translation_status_en = v_status ->> 'en', translation_status_bg = v_status ->> 'bg',
          category = v_in ->> 'category', language = v_in ->> 'language', visibility = v_in ->> 'visibility',
          version = v_in ->> 'version', chapter_id = v_chapter, file_type = v_in ->> 'fileType', file_name = v_in ->> 'fileName',
          file_size = (v_obj ->> 'size')::bigint, content_type = v_obj ->> 'mimetype', checksum_sha256 = v_sum,
          storage_path = v_path, updated_at = v_at
         where id = v_old.id
        returning * into v_new;
        v_updated := v_updated + 1;
        perform internal.audit_append('resource.imported', 'resource', v_new.id::text, v_new.chapter_id, null, 'resourcesDb.audit.imported',
          pg_catalog.jsonb_build_object('title', coalesce(nullif(v_new.title_en, ''), v_new.title_bg)),
          pg_catalog.jsonb_build_object('category', v_new.category, 'language', v_new.language, 'version', v_new.version, 'created', false),
          p_actor, false, null);
      end if;
    end if;
  end loop;

  return pg_catalog.jsonb_build_object('created', v_created, 'updated', v_updated, 'unchanged', v_unchanged);
end $$;

revoke all on function public.service_resource_import(jsonb, uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_resource_import(jsonb, uuid, uuid) to service_role;
