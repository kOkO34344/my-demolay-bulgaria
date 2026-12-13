-- Integration (M3.7), mirror and cleanup triggers. They keep translation_reviews equal to the owners'
-- states without any change to the content, events or resources RPCs. All are AFTER ... FOR EACH ROW,
-- SECURITY DEFINER, with no grant. The editor is always auth.uid() (null for seeds, edge functions and
-- migrations: a system write has no editor).

create function internal.translation_mirror_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if tg_op = 'DELETE' then
    -- a post delete cascading to its translations must not recreate ledger rows
    if exists (select 1 from public.posts p where p.id = old.post_id) then
      perform internal.translation_touch('announcement', old.post_id, old.locale, 'missing', v_uid, true);
    end if;
    return null;
  end if;
  perform internal.translation_touch('announcement', new.post_id, new.locale, new.state, v_uid,
    case when tg_op = 'INSERT' then true
         else new.title is distinct from old.title or new.summary is distinct from old.summary or new.body is distinct from old.body end);
  return null;
end $$;

create function internal.translation_mirror_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  l text;
  v_new text;
  v_old text;
  v_text boolean;
begin
  foreach l in array array['en', 'bg'] loop
    v_new := case l when 'en' then new.translation_status_en else new.translation_status_bg end;
    if tg_op = 'INSERT' then
      perform internal.translation_touch('event', new.id, l, v_new, v_uid, true);
    else
      v_old := case l when 'en' then old.translation_status_en else old.translation_status_bg end;
      v_text := case l
        when 'en' then new.title_en is distinct from old.title_en or new.summary_en is distinct from old.summary_en or new.description_en is distinct from old.description_en
        else new.title_bg is distinct from old.title_bg or new.summary_bg is distinct from old.summary_bg or new.description_bg is distinct from old.description_bg end;
      if v_text or v_new is distinct from v_old then
        perform internal.translation_touch('event', new.id, l, v_new, v_uid, v_text);
      end if;
    end if;
  end loop;
  return null;
end $$;

create function internal.translation_mirror_resource() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  l text;
  v_new text;
  v_old text;
  v_text boolean;
begin
  foreach l in array array['en', 'bg'] loop
    v_new := case l when 'en' then new.translation_status_en else new.translation_status_bg end;
    if tg_op = 'INSERT' then
      perform internal.translation_touch('resource', new.id, l, v_new, v_uid, true);
    else
      v_old := case l when 'en' then old.translation_status_en else old.translation_status_bg end;
      v_text := case l
        when 'en' then new.title_en is distinct from old.title_en or new.description_en is distinct from old.description_en
        else new.title_bg is distinct from old.title_bg or new.description_bg is distinct from old.description_bg end;
      if v_text or v_new is distinct from v_old then
        perform internal.translation_touch('resource', new.id, l, v_new, v_uid, v_text);
      end if;
    end if;
  end loop;
  return null;
end $$;

-- Deleting an item deletes its ledger rows. The zz_ prefix makes it fire after the foreign-key triggers.
create function internal.translation_reviews_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.translation_reviews tr
   where tr.entity_id = old.id
     and tr.entity_type = case tg_table_name when 'posts' then 'announcement' when 'events' then 'event' else 'resource' end;
  return null;
end $$;

revoke all on function internal.translation_mirror_post(), internal.translation_mirror_event(),
  internal.translation_mirror_resource(), internal.translation_reviews_cleanup() from public, anon, authenticated;

create trigger translation_mirror_ins_upd after insert or update of title, summary, body, state on public.post_translations
  for each row execute function internal.translation_mirror_post();
create trigger translation_mirror_del after delete on public.post_translations
  for each row execute function internal.translation_mirror_post();
create trigger translation_mirror after insert or update of title_en, title_bg, summary_en, summary_bg, description_en, description_bg,
    translation_status_en, translation_status_bg on public.events
  for each row execute function internal.translation_mirror_event();
create trigger translation_mirror after insert or update of title_en, title_bg, description_en, description_bg,
    translation_status_en, translation_status_bg on public.resources
  for each row execute function internal.translation_mirror_resource();

create trigger zz_translation_reviews_cleanup after delete on public.posts
  for each row execute function internal.translation_reviews_cleanup();
create trigger zz_translation_reviews_cleanup after delete on public.events
  for each row execute function internal.translation_reviews_cleanup();
create trigger zz_translation_reviews_cleanup after delete on public.resources
  for each row execute function internal.translation_reviews_cleanup();
