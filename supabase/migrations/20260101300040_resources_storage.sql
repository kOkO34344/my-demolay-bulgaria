-- Resources storage: one private bucket, upload-only for authenticated users, and only into a path that an
-- open reservation (public.resource_uploads, created by begin_resource_upload) authorizes. Objects are
-- immutable: there is no SELECT, UPDATE or DELETE policy for authenticated or anon, so a new version is a
-- new path and reads, signed URLs and the sweeper belong to service_role (the M4 edge function
-- `resource-download` signs or watermarks after request_resource_download authorized the caller).
--
-- Sweeper (M4 edge job, not built here): deletes unconsumed reservations older than 24 h with their
-- objects, and superseded objects. No antivirus scan in M3 (open question for the product owner).
--
-- Spike result: the migration owner (postgres) may create policies on storage.objects, in the DB-only
-- stack as for the avatars bucket of the foundation, so no supabase_storage_admin step is needed.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resources', 'resources', false, 524288000, array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/png', 'image/jpeg', 'image/svg+xml',
  'application/zip', 'application/x-zip-compressed',
  'video/mp4', 'text/plain'])
on conflict (id) do update
  set public = false, file_size_limit = 524288000, allowed_mime_types = excluded.allowed_mime_types;

-- True when the caller holds an open reservation for exactly this object name: own, unconsumed and under
-- one hour old. Evaluated per storage.objects row on INSERT only.
create function app.resource_upload_slot_open(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.resource_uploads u
     where u.storage_path = p_name
       and u.uploaded_by = (select auth.uid())
       and u.consumed_at is null
       and u.created_at > internal.now() - interval '1 hour')
$$;

revoke all on function app.resource_upload_slot_open(text) from public, anon;
grant execute on function app.resource_upload_slot_open(text) to authenticated;

create policy resources_objects_insert_uploader on storage.objects for insert to authenticated
  with check (bucket_id = 'resources' and (select app.is_active())
              and owner = (select auth.uid())
              and (select app.resource_upload_slot_open(name)));
