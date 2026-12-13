-- Content (M3.1), triggers: audience validity, the deferred readiness check, the public sign-off guard
-- (finding C2) and the immutable slug. Maintenance triggers keep running in seeds; only
-- internal.require_audit honours the seed gate.

-- Chapter ids are unique and exist (field audience.chapterIds).
create function internal.posts_audience_valid() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(distinct c) from unnest(new.chapter_ids) c) <> cardinality(new.chapter_ids) then
    perform internal.raise_validation('dbCore.errors.invalidInput',
      pg_catalog.jsonb_build_object('audience.chapterIds', 'validation.selectOption'));
  end if;
  if exists (select 1 from unnest(new.chapter_ids) c where not exists (select 1 from public.chapters ch where ch.id = c)) then
    perform internal.raise_validation('dbCore.errors.invalidInput',
      pg_catalog.jsonb_build_object('audience.chapterIds', 'messages.validation.unknownChapter'));
  end if;
  return new;
end $$;
create trigger posts_audience_valid before insert or update of audience_scope, chapter_ids on public.posts
  for each row execute function internal.posts_audience_valid();

-- A public slug is set once and never changes.
create function internal.posts_slug_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.public_slug is not null and new.public_slug is distinct from old.public_slug then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'immutable');
  end if;
  return new;
end $$;
create trigger posts_slug_immutable before update of public_slug on public.posts
  for each row execute function internal.posts_slug_immutable();

-- Deferred readiness: a submitted or published post has en and bg title, summary and body, and every
-- photo is described in both languages. Checked at commit, so an RPC may write the pieces in any order.
create function internal.post_ready_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_post uuid;
  v_status text;
begin
  if tg_table_name = 'posts' then
    v_post := case when tg_op = 'DELETE' then old.id else new.id end;
  elsif tg_op = 'DELETE' then
    v_post := old.post_id;
  else
    v_post := new.post_id;
  end if;
  select p.status into v_status from public.posts p where p.id = v_post;
  if v_status is null or v_status not in ('submitted', 'published') then
    return null;
  end if;
  if exists (
       select 1 from unnest(array['en', 'bg']) l
        where not exists (select 1 from public.post_translations t
                           where t.post_id = v_post and t.locale = l
                             and btrim(t.title) <> '' and btrim(t.summary) <> '' and btrim(t.body) <> ''))
     or exists (select 1 from public.post_photos ph
                 where ph.post_id = v_post and (btrim(ph.alt_en) = '' or btrim(ph.alt_bg) = '')) then
    perform internal.raise_validation('dbCore.errors.invalidInput',
      pg_catalog.jsonb_build_object('translations', 'validation.required'));
  end if;
  return null;
end $$;
create constraint trigger post_ready_check_posts after insert or update on public.posts
  deferrable initially deferred for each row execute function internal.post_ready_check();
create constraint trigger post_ready_check_translations after insert or update or delete on public.post_translations
  deferrable initially deferred for each row execute function internal.post_ready_check();
create constraint trigger post_ready_check_photos after insert or update on public.post_photos
  deferrable initially deferred for each row execute function internal.post_ready_check();

-- Finding C2: changing the title, summary or body of a published post that asked for the public site
-- clears the sign-off, whoever writes it (create/update RPCs and the translation RPCs alike).
create function internal.post_translations_public_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT'
     or new.title is distinct from old.title or new.summary is distinct from old.summary or new.body is distinct from old.body then
    update public.posts
       set public_approved_by = null, public_approved_at = null
     where id = new.post_id and status = 'published' and public_requested and public_approved_by is not null;
  end if;
  return null;
end $$;
create trigger post_translations_public_guard after insert or update on public.post_translations
  for each row execute function internal.post_translations_public_guard();

revoke all on function internal.posts_audience_valid(), internal.posts_slug_immutable(), internal.post_ready_check(),
  internal.post_translations_public_guard() from public, anon, authenticated;
