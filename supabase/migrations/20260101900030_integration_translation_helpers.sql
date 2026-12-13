-- Integration (M3.7), translation helpers. Ports of translations.ts (TRANSLATION_FIELDS, isEditable,
-- announcementTarget, eventTarget, resourceTarget, canTranslate, sourceLocaleOf). The text and the state
-- of a language version are read from the owning tables; translation_reviews adds the last editor only.
--
-- Three helpers are not part of the item's list but keep the RPCs small and are owned by this band:
--   internal.translation_visible  the row-level visibility of the three source policies, callable from
--                                 definer code (an invoker helper called inside a definer RPC would run
--                                 as the function owner and bypass RLS, so it could not mask anything);
--   internal.translation_task_of  the exact-key TranslationTask builder shared by the queue and the writers;
--   internal.translation_task     the same for one item.

create function internal.translation_state_rank(p_state text) returns int
language sql immutable set search_path = '' as $$
  select case p_state when 'missing' then 0 when 'needs_review' then 1 else 2 end
$$;

-- One row, always. found = false and everything else null when the item does not exist. With p_lock the
-- source row is locked (for update) before it is read.
create function internal.translation_ctx(p_type text, p_id uuid, p_locale text, p_lock boolean default false)
returns table (found boolean, scope text, chapter_id uuid, chapter_ids uuid[], editable boolean, complete boolean,
               state text, last_editor uuid, fields jsonb, title jsonb, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_post public.posts%rowtype;
  v_ev public.events%rowtype;
  v_res public.resources%rowtype;
  v_scope text;
  v_chapter uuid;
  v_ids uuid[];
  v_editable boolean;
  v_state text;
  v_fields jsonb;
  v_title jsonb;
  v_updated timestamptz;
  v_editor uuid;
begin
  if p_type is null or p_type not in ('announcement', 'event', 'resource') then
    perform internal.raise_validation('integration.errors.invalidQuery', pg_catalog.jsonb_build_object('entityType', 'validation.selectOption'));
  end if;
  if p_locale is null or p_locale not in ('en', 'bg') then
    perform internal.raise_validation('integration.errors.invalidQuery', pg_catalog.jsonb_build_object('locale', 'validation.selectOption'));
  end if;
  if p_type = 'announcement' then
    if p_lock then
      perform 1 from public.posts p where p.id = p_id for update;
    end if;
    select * into v_post from public.posts p where p.id = p_id;
    if v_post.id is not null then
      v_scope := case v_post.audience_scope when 'chapter' then 'chapter' when 'multi_chapter' then 'multi' else 'national' end;
      v_chapter := v_post.chapter_id;
      v_ids := v_post.chapter_ids;
      v_editable := v_post.status <> 'archived';
      v_updated := v_post.updated_at;
      select pg_catalog.jsonb_build_object('title', coalesce(pg_catalog.btrim(t.title), ''),
                                           'summary', coalesce(pg_catalog.btrim(t.summary), ''),
                                           'body', coalesce(pg_catalog.btrim(t.body), '')),
             coalesce(t.state, 'missing')
        into v_fields, v_state
        from (select 1) d left join public.post_translations t on t.post_id = p_id and t.locale = p_locale;
      v_title := pg_catalog.jsonb_build_object(
        'en', coalesce((select pg_catalog.btrim(t.title) from public.post_translations t where t.post_id = p_id and t.locale = 'en'), ''),
        'bg', coalesce((select pg_catalog.btrim(t.title) from public.post_translations t where t.post_id = p_id and t.locale = 'bg'), ''));
    end if;
  elsif p_type = 'event' then
    if p_lock then
      perform 1 from public.events e where e.id = p_id for update;
    end if;
    select * into v_ev from public.events e where e.id = p_id;
    if v_ev.id is not null then
      v_scope := case when v_ev.scope = 'national' or v_ev.chapter_id is null then 'national' else 'chapter' end;
      v_chapter := v_ev.chapter_id;
      v_ids := '{}'::uuid[];
      v_editable := v_ev.status <> 'cancelled';
      v_updated := v_ev.updated_at;
      v_fields := case p_locale
        when 'en' then pg_catalog.jsonb_build_object('title', pg_catalog.btrim(v_ev.title_en), 'summary', pg_catalog.btrim(v_ev.summary_en), 'description', pg_catalog.btrim(v_ev.description_en))
        else pg_catalog.jsonb_build_object('title', pg_catalog.btrim(v_ev.title_bg), 'summary', pg_catalog.btrim(v_ev.summary_bg), 'description', pg_catalog.btrim(v_ev.description_bg)) end;
      v_state := case p_locale when 'en' then v_ev.translation_status_en else v_ev.translation_status_bg end;
      v_title := pg_catalog.jsonb_build_object('en', pg_catalog.btrim(v_ev.title_en), 'bg', pg_catalog.btrim(v_ev.title_bg));
    end if;
  else
    if p_lock then
      perform 1 from public.resources r where r.id = p_id for update;
    end if;
    select * into v_res from public.resources r where r.id = p_id;
    if v_res.id is not null then
      v_scope := case when v_res.chapter_id is null then 'national' else 'chapter' end;
      v_chapter := v_res.chapter_id;
      v_ids := '{}'::uuid[];
      v_editable := v_res.status <> 'archived';
      v_updated := v_res.updated_at;
      v_fields := case p_locale
        when 'en' then pg_catalog.jsonb_build_object('title', pg_catalog.btrim(v_res.title_en), 'description', pg_catalog.btrim(v_res.description_en))
        else pg_catalog.jsonb_build_object('title', pg_catalog.btrim(v_res.title_bg), 'description', pg_catalog.btrim(v_res.description_bg)) end;
      v_state := case p_locale when 'en' then v_res.translation_status_en else v_res.translation_status_bg end;
      v_title := pg_catalog.jsonb_build_object('en', pg_catalog.btrim(v_res.title_en), 'bg', pg_catalog.btrim(v_res.title_bg));
    end if;
  end if;
  if v_scope is null then
    return query select false, null::text, null::uuid, null::uuid[], null::boolean, null::boolean, null::text,
                        null::uuid, null::jsonb, null::jsonb, null::timestamptz;
    return;
  end if;
  select tr.last_editor into v_editor from public.translation_reviews tr
   where tr.entity_type = p_type and tr.entity_id = p_id and tr.locale = p_locale;
  return query select true, v_scope, v_chapter, v_ids, v_editable,
                      not exists (select 1 from pg_catalog.jsonb_each_text(v_fields) e where e.value = ''),
                      v_state, v_editor, v_fields, v_title, v_updated;
end $$;

-- The union of the three sources: the only place they are combined.
create function internal.translation_entities()
returns table (entity_type text, entity_id uuid, scope text, chapter_id uuid, chapter_ids uuid[], editable boolean,
               title jsonb, state_en text, state_bg text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select 'announcement'::text, p.id,
         case p.audience_scope when 'chapter' then 'chapter' when 'multi_chapter' then 'multi' else 'national' end,
         p.chapter_id, p.chapter_ids, p.status <> 'archived',
         pg_catalog.jsonb_build_object('en', coalesce(pg_catalog.btrim(en.title), ''), 'bg', coalesce(pg_catalog.btrim(bg.title), '')),
         coalesce(en.state, 'missing'), coalesce(bg.state, 'missing'), p.updated_at
    from public.posts p
    left join public.post_translations en on en.post_id = p.id and en.locale = 'en'
    left join public.post_translations bg on bg.post_id = p.id and bg.locale = 'bg'
  union all
  select 'event'::text, e.id, case when e.scope = 'national' or e.chapter_id is null then 'national' else 'chapter' end,
         e.chapter_id, '{}'::uuid[], e.status <> 'cancelled',
         pg_catalog.jsonb_build_object('en', pg_catalog.btrim(e.title_en), 'bg', pg_catalog.btrim(e.title_bg)),
         e.translation_status_en, e.translation_status_bg, e.updated_at
    from public.events e
  union all
  select 'resource'::text, r.id, case when r.chapter_id is null then 'national' else 'chapter' end,
         r.chapter_id, '{}'::uuid[], r.status <> 'archived',
         pg_catalog.jsonb_build_object('en', pg_catalog.btrim(r.title_en), 'bg', pg_catalog.btrim(r.title_bg)),
         r.translation_status_en, r.translation_status_bg, r.updated_at
    from public.resources r
$$;

-- can(subject, perm, targetOf(entity)): national, chapter or multi-chapter target. The callee validates p_perm.
create function internal.translation_can(p_perm text, p_scope text, p_chapter uuid, p_chapter_ids uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_scope
    when 'national' then app.can_obj(p_perm, null::uuid)
    when 'chapter' then app.can_obj(p_perm, p_chapter)
    when 'multi' then app.can_all_chapters(p_perm, p_chapter_ids)
    else false end
$$;

-- canTranslate: translation.create or translation.review at the item's target. False for a missing item
-- and for a caller that is not active.
create function app.can_translate_entity(p_type text, p_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  c record;
begin
  if not app.is_active() then
    return false;
  end if;
  select * into c from internal.translation_ctx(p_type, p_id, 'en');
  if not c.found then
    return false;
  end if;
  return internal.translation_can('translation.create', c.scope, c.chapter_id, c.chapter_ids)
      or internal.translation_can('translation.review', c.scope, c.chapter_id, c.chapter_ids);
end $$;

-- The item is readable by the caller, evaluated under the caller's own RLS on the source tables.
create function app.can_see_translation_entity(p_type text, p_id uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select case p_type
    when 'announcement' then exists (select 1 from public.posts p where p.id = p_id)
    when 'event' then exists (select 1 from public.events e where e.id = p_id)
    when 'resource' then exists (select 1 from public.resources r where r.id = p_id)
    else false end
$$;

-- The same visibility as the three SELECT policies, for definer code (copied from events_select_member,
-- resources_select_member and app.can_view_post_row; the pgTAP files compare both on every fixture).
create function internal.translation_visible(p_type text, p_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_type = 'announcement' then
    return exists (select 1 from public.posts p
                    where p.id = p_id
                      and app.can_view_post_row(p.status, p.audience_scope, p.chapter_ids, p.audience_visibility, p.author_id));
  elsif p_type = 'event' then
    return exists (select 1 from public.events e
                    where e.id = p_id
                      and ((e.status <> 'draft' and (
                              app.holds_all_chapters('event.read')
                           or e.chapter_id = any (app.chapters_for('event.read'))
                           or (e.chapter_id is null and app.can_anywhere('event.read'))))
                        or (e.status = 'draft' and (
                              app.holds_all_chapters('event.update')
                           or e.chapter_id = any (app.chapters_for('event.update'))
                           or (e.chapter_id is null and app.holds_national('event.update'))))));
  elsif p_type = 'resource' then
    return exists (select 1 from public.resources r
                    where r.id = p_id
                      and case when r.status = 'archived' then
                               r.chapter_id = any (app.chapters_for('resource.archive'))
                            or (r.chapter_id is null and app.holds_national('resource.archive'))
                          else
                               (r.chapter_id = any (app.chapters_for('resource.read'))
                                or (r.chapter_id is null and app.can_anywhere('resource.read')))
                           and (r.category <> 'rituals'
                                or r.chapter_id = any (app.chapters_for('ritual.read'))
                                or (r.chapter_id is null and app.can_anywhere('ritual.read')))
                           and (r.visibility = 'all_members'
                                or r.chapter_id = any (app.chapters_for('post.create'))
                                or r.chapter_id = any (app.chapters_for('event.create'))
                                or (r.chapter_id is null and (app.can_anywhere('post.create') or app.can_anywhere('event.create'))))
                          end);
  end if;
  return false;
end $$;

-- The single writer of translation_reviews (called by the mirror triggers only).
create function internal.translation_touch(p_type text, p_id uuid, p_locale text, p_state text, p_editor uuid, p_text_changed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_at timestamptz := internal.now();
begin
  insert into public.translation_reviews as t (entity_type, entity_id, locale, state, last_editor, reviewed_by, reviewed_at, updated_at, created_at)
  values (p_type, p_id, p_locale, p_state,
          case when p_text_changed then p_editor end,
          case when p_state = 'reviewed' then p_editor end,
          case when p_state = 'reviewed' then v_at end,
          v_at, v_at)
  on conflict (entity_type, entity_id, locale) do update
    set state = excluded.state,
        updated_at = v_at,
        last_editor = case when p_text_changed then p_editor else t.last_editor end,
        reviewed_by = case when excluded.state <> 'reviewed' then null
                           when t.state = 'reviewed' and not p_text_changed then t.reviewed_by
                           else p_editor end,
        reviewed_at = case when excluded.state <> 'reviewed' then null
                           when t.state = 'reviewed' and not p_text_changed then t.reviewed_at
                           else v_at end;
end $$;

-- The exact-key TranslationTask (domain/types/translations.ts).
create function internal.translation_task_of(p_type text, p_id uuid, p_chapter uuid, p_title jsonb, p_state_en text, p_state_bg text, p_updated timestamptz) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p_type || ':' || p_id::text,
    'entityType', p_type,
    'entityId', p_id,
    'chapterId', p_chapter,
    'title', p_title,
    'sourceLocale', case when p_state_en = 'reviewed' then 'en' when p_state_bg = 'reviewed' then 'bg' else 'en' end,
    'locales', pg_catalog.jsonb_build_object('en', p_state_en, 'bg', p_state_bg),
    'updatedAt', internal.iso(p_updated))
$$;

create function internal.translation_task(p_type text, p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select internal.translation_task_of(e.entity_type, e.entity_id, e.chapter_id, e.title, e.state_en, e.state_bg, e.updated_at)
    from internal.translation_entities() e where e.entity_type = p_type and e.entity_id = p_id
$$;

revoke all on function internal.translation_state_rank(text), internal.translation_ctx(text, uuid, text, boolean),
  internal.translation_entities(), internal.translation_can(text, text, uuid, uuid[]),
  internal.translation_visible(text, uuid), internal.translation_touch(text, uuid, text, text, uuid, boolean),
  internal.translation_task_of(text, uuid, uuid, jsonb, text, text, timestamptz), internal.translation_task(text, uuid)
  from public, anon, authenticated;
revoke all on function app.can_translate_entity(text, uuid), app.can_see_translation_entity(text, uuid) from public, anon;
grant execute on function app.can_translate_entity(text, uuid), app.can_see_translation_entity(text, uuid) to authenticated;
