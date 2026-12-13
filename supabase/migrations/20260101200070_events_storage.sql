-- Event images: a private bucket. Object names are events/<event_id>/<uuid>.<webp|jpg|png>.
--  * SELECT: the event in path segment 2 is readable by the caller (the same predicate as the events policy).
--  * INSERT, UPDATE, DELETE: the caller holds event.update in the event's scope, the event is not cancelled
--    and the account is active. One image per event (events.image_path, set by set_event_image).
-- Organizers must not upload member photos; that is guidance, not enforced here.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-images', 'event-images', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

create function app.event_image_can_read(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_event uuid := internal.try_uuid(split_part(p_name, '/', 2));
  e record;
begin
  if (select auth.uid()) is null or v_event is null or split_part(p_name, '/', 1) <> 'events' or not app.is_active() then
    return false;
  end if;
  select ev.status, ev.chapter_id into e from public.events ev where ev.id = v_event;
  return found and app.can_view_event_row(e.status, e.chapter_id);
end $$;

create function app.event_image_can_write(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_event uuid := internal.try_uuid(split_part(p_name, '/', 2));
  e record;
begin
  if (select auth.uid()) is null or v_event is null or split_part(p_name, '/', 1) <> 'events' or not app.is_active() then
    return false;
  end if;
  select ev.status, ev.chapter_id into e from public.events ev where ev.id = v_event;
  return found and e.status <> 'cancelled' and app.can_obj('event.update', e.chapter_id);
end $$;

revoke all on function app.event_image_can_read(text), app.event_image_can_write(text) from public, anon;
grant execute on function app.event_image_can_read(text), app.event_image_can_write(text) to authenticated;

create policy event_images_select on storage.objects for select to authenticated
  using (bucket_id = 'event-images' and (select app.event_image_can_read(name)));
create policy event_images_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'event-images' and (select app.event_image_can_write(name)));
create policy event_images_update on storage.objects for update to authenticated
  using (bucket_id = 'event-images' and (select app.event_image_can_write(name)))
  with check (bucket_id = 'event-images' and (select app.event_image_can_write(name)));
create policy event_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'event-images' and (select app.event_image_can_write(name)));
