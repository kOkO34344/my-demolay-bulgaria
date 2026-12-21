-- Resources storage: make real uploads work (M4a.8, found by the first upload through the Storage API).
--
-- Two things in the M3 policy kept every upload from working, and the pgTAP tests could not see either,
-- because they insert rows by hand:
--   1. The Storage API records the uploader in `owner_id` (text) and leaves the deprecated `owner` column
--      empty, so the INSERT policy `owner = auth.uid()` refused every real upload. The check is dropped:
--      the reservation already decides who may write which path (own, unconsumed, under one hour old, and
--      the path is unique), so the owner column added nothing.
--   2. The Storage API writes an object with `INSERT ... RETURNING`, and Postgres checks the SELECT policies
--      of the table against a row that an INSERT returns. A SELECT policy with the same predicate as the
--      INSERT policy is added: the reservation of its path is the caller's and is open. Once
--      `create_resource` or `update_resource` consumes the reservation, or an hour has passed, nobody but the
--      service role can read the object: the browser still cannot sign a URL for a stored file, and downloads
--      stay behind `request_resource_download` and the `resource-download` function.
drop policy resources_objects_insert_uploader on storage.objects;

create policy resources_objects_insert_uploader on storage.objects for insert to authenticated
  with check (bucket_id = 'resources' and (select app.is_active())
              and (select app.resource_upload_slot_open(name)));

create policy resources_objects_select_open_slot on storage.objects for select to authenticated
  using (bucket_id = 'resources' and (select app.resource_upload_slot_open(name)));
