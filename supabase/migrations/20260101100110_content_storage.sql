-- Content (M3.1), storage: the private post-photos bucket (3 MB, jpeg/png/webp, signed URLs only).
-- Object names are <post_id>/<photo_id>.<ext>. Authenticated only, no UPDATE policy, no anon policy.
-- Photos are never copied to a public bucket. The attachments bucket and the orphan sweep are M4.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-photos', 'post-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- write = false (SELECT): the object is the photo of a post the caller can see, or the caller may edit
-- the post in that folder (preview before the photo is saved on the post).
-- write = true (INSERT, DELETE): the folder's post exists, is not archived, the caller may edit it and
-- the name has the form <post_id>/<uuid>.(jpg|png|webp). try_uuid keeps a bad path from raising.
create function app.post_storage_can(p_name text, p_write boolean) returns boolean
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
  v_can_edit := internal.post_can_edit(v_uid, v_post.status, v_target);
  if p_write then
    return v_post.status <> 'archived' and v_can_edit
       and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$';
  end if;
  return v_can_edit
     or (exists (select 1 from public.post_photos ph where ph.post_id = v_post_id and ph.storage_path = p_name)
         and app.can_view_post_row(v_post.status, v_post.audience_scope, v_post.chapter_ids, v_post.audience_visibility, v_post.author_id));
end $$;

revoke all on function app.post_storage_can(text, boolean) from public, anon;
grant execute on function app.post_storage_can(text, boolean) to authenticated;

create policy post_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'post-photos' and (select app.post_storage_can(name, false)));
create policy post_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'post-photos' and (select app.post_storage_can(name, true)));
create policy post_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'post-photos' and (select app.post_storage_can(name, true)));
