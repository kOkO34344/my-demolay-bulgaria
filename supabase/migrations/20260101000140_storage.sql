-- Avatars: a private bucket, written only into the caller's own folder, read through app.avatar_can_read.
-- Object names are <user_id>/avatar/<uuid>.<ext>. No anon policy and none for pending, suspended or
-- expelled readers; policy, not secrecy, is the control. Original kept; resized copies come from an
-- edge function in M4.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Own folder, or an active member allowed to see the owner's avatar:
--  * the caller holds chapter.read (members, seniors, advisors; never parents) or
--    member.access.manage covering the owner's chapter, and
--  * the owner is active and show_in_directory, or the caller holds member.access.manage for the owner's chapter.
create function app.avatar_can_read(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_owner uuid := internal.try_uuid(split_part(p_name, '/', 1));
  m public.members%rowtype;
  v_target jsonb;
begin
  if v_uid is null or v_owner is null or not app.is_active() then
    return false;
  end if;
  if v_owner = v_uid then
    return true;
  end if;
  select * into m from public.members where user_id = v_owner;
  if not found or m.status <> 'active' then
    return false;
  end if;
  v_target := pg_catalog.jsonb_build_object('chapterId', m.chapter_id);
  if internal.can_for(v_uid, 'member.access.manage', v_target, internal.now()) then
    return true;
  end if;
  return m.show_in_directory and internal.can_for(v_uid, 'chapter.read', v_target, internal.now());
end $$;

revoke all on function app.avatar_can_read(text) from public, anon;
grant execute on function app.avatar_can_read(text) to authenticated;

create policy avatars_select on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (select app.avatar_can_read(name)));
create policy avatars_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (select app.is_active())
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and (storage.foldername(name))[2] = 'avatar');
create policy avatars_update_own on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (select app.is_active()) and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (select app.is_active()) and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy avatars_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (select app.is_active()) and (storage.foldername(name))[1] = (select auth.uid())::text);
