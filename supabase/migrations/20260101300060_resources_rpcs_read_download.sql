-- Resources: read RPCs and the download authorization point.
--
-- list_resources and get_resource are SECURITY DEFINER because the uploader is internal.person_ref, which
-- invokers cannot reach; visibility is enforced through internal.resource_visible_to (the same decision
-- as the RLS policy, proven equal by 83_resources_rls.sql). They return the exact-key ResourceView DTO.
--
-- request_resource_download is the ONLY download authorization point. It counts at authorization (one
-- atomic upsert, no read-then-write), logs ritual downloads per reader and returns the storage coordinates
-- for the M4 edge function `resource-download`, which calls it with the user's JWT and then signs or
-- watermarks with the service role. No signed URL is ever returned from SQL. A download is not an
-- administrative action, so it writes no audit_log row (the ritual log is the trace).

create function public.list_resources(
  p_category text default null, p_language text default 'all', p_search text default null,
  p_scope text default 'all', p_chapter_id uuid default null, p_include_archived boolean default false,
  p_page integer default 1, p_page_size integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz;
  v_page int := greatest(coalesce(p_page, 1), 1);
  v_size int := least(greatest(coalesce(p_page_size, 50), 1), 100);
  v_like text;
  v_items jsonb;
  v_total int;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_category is not null and p_category <> 'all'
     and not (p_category = any (array['new_members', 'meetings', 'events', 'policies', 'leadership', 'rituals', 'forms', 'branding'])) then
    perform internal.resource_invalid('validation.selectOption', 'category');
  end if;
  if p_language is not null and not (p_language = any (array['all', 'en', 'bg', 'both'])) then
    perform internal.resource_invalid('validation.selectOption', 'language');
  end if;
  if p_scope is not null and not (p_scope = any (array['all', 'national', 'chapter'])) then
    perform internal.resource_invalid('validation.selectOption', 'scope');
  end if;
  v_at := internal.now();
  v_like := case when btrim(coalesce(p_search, '')) = '' then null
                 else '%' || replace(replace(replace(lower(btrim(p_search)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  with f as (
    select r.id, row_number() over (order by r.updated_at desc, r.id) as ord
      from public.resources r
     where (p_category is null or p_category = 'all' or r.category = p_category)
       and (p_language is null or p_language = 'all' or (p_language = 'both' and r.language = 'both')
            or (p_language <> 'both' and r.language in (p_language, 'both')))
       and (p_scope is null or p_scope = 'all' or (p_scope = 'national' and r.chapter_id is null)
            or (p_scope = 'chapter' and r.chapter_id is not null))
       and (p_chapter_id is null or r.chapter_id = p_chapter_id)
       and (coalesce(p_include_archived, false) or r.status = 'active')
       and (v_like is null or r.search_text like v_like escape '\')
       and internal.resource_visible_to(v_uid, r.chapter_id, r.status, r.category, r.visibility, v_at))
  select (select count(*)::int from f),
         (select coalesce(pg_catalog.jsonb_agg(internal.resource_dto(r) order by f.ord), '[]'::jsonb)
            from f join public.resources r on r.id = f.id
           where f.ord > (v_page - 1)::bigint * v_size and f.ord <= v_page::bigint * v_size)
    into v_total, v_items;
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total);
end $$;

create function public.get_resource(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.resources;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  select * into v_row from public.resources r where r.id = p_id;
  if not found or not internal.resource_visible_to(v_uid, v_row.chapter_id, v_row.status, v_row.category, v_row.visibility, internal.now()) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return internal.resource_dto(v_row);
end $$;

create function public.request_resource_download(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz;
  v_row public.resources;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_at := internal.now();
  select * into v_row from public.resources r where r.id = p_id for share;
  -- identical for a missing and a hidden id
  if not found or not internal.resource_visible_to(v_uid, v_row.chapter_id, v_row.status, v_row.category, v_row.visibility, v_at) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_row.status = 'archived' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  insert into public.resource_download_counts as c (resource_id, download_count) values (v_row.id, 1)
  on conflict (resource_id) do update set download_count = c.download_count + 1;
  if v_row.category = 'rituals' then
    insert into public.resource_download_log (resource_id, user_id, chapter_id, downloaded_at, watermarked)
    values (v_row.id, v_uid, v_row.chapter_id, v_at, true);
  end if;
  return pg_catalog.jsonb_build_object(
    'resourceId', v_row.id, 'bucket', v_row.storage_bucket, 'path', v_row.storage_path,
    'fileName', v_row.file_name, 'contentType', v_row.content_type, 'fileSize', v_row.file_size,
    'watermark', v_row.category = 'rituals', 'reader', internal.person_ref(v_uid),
    'requestedAt', internal.iso(v_at));
end $$;

revoke all on function public.list_resources(text, text, text, text, uuid, boolean, integer, integer),
  public.get_resource(uuid), public.request_resource_download(uuid) from public, anon;
grant execute on function public.list_resources(text, text, text, text, uuid, boolean, integer, integer),
  public.get_resource(uuid), public.request_resource_download(uuid) to authenticated;
