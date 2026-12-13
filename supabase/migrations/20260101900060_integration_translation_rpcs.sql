-- Integration (M3.7), translation RPCs: list_translation_tasks, update_translation and
-- mark_translation_reviewed (ports of listTasks, updateTranslation and markReviewed). Definer functions
-- following the foundation RPC pattern; the text and the state are written to the owning tables and the
-- mirror triggers of …900050 keep translation_reviews current. Audit rows carry the source item's entity
-- type. No notification is sent (decision D-translation-silent).

-- The audit row of one translation write.
create function internal.translation_audit(p_action text, p_type text, p_id uuid, p_locale text, p_state text,
                                           p_chapter uuid, p_title jsonb, p_request_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_en text := coalesce(p_title ->> 'en', '');
  v_bg text := coalesce(p_title ->> 'bg', '');
begin
  perform internal.audit_append(p_action, p_type, p_id::text, p_chapter, null,
    case
      when p_action = 'translation.updated' and p_locale = 'en' then 'messages.audit.translationUpdatedEn'
      when p_action = 'translation.updated' then 'messages.audit.translationUpdatedBg'
      when p_locale = 'en' then 'messages.audit.translationReviewedEn'
      else 'messages.audit.translationReviewedBg' end,
    pg_catalog.jsonb_build_object('title', internal.loc(coalesce(nullif(v_en, ''), v_bg), coalesce(nullif(v_bg, ''), v_en))),
    pg_catalog.jsonb_build_object('entityType', p_type, 'locale', p_locale, 'state', p_state),
    null, false, p_request_id);
end $$;

-- A repeated (actor, request id): true when it already produced a translation action on this very
-- item (a replay: nothing is written), a PT409 when the id was used for anything else.
create function internal.translation_replay(p_actor uuid, p_request_id uuid, p_type text, p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  a public.audit_log%rowtype;
begin
  if p_request_id is null then
    return false;
  end if;
  select * into a from public.audit_log l where l.actor_id = p_actor and l.request_id = p_request_id;
  if a.seq is null then
    return false;
  end if;
  if a.action in ('translation.updated', 'translation.reviewed') and a.entity_type = p_type and a.entity_id = p_id::text then
    return true;
  end if;
  perform internal.raise_conflict('dbCore.errors.requestIdReused');
  return false;
end $$;

create function public.list_translation_tasks(p_query jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_q jsonb := coalesce(p_query, '{}'::jsonb);
  v_key text;
  v_state text;
  v_type text;
  v_locale text;
  v_search text := '';
  v_limit int := 50;
  v_offset int := 0;
  v_n numeric;
  v_total int;
  v_items jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('integration.errors.forbidden', 'account_inactive');
  end if;
  if not (app.can_anywhere('translation.create') or app.can_anywhere('translation.review')) then
    perform internal.raise_forbidden('integration.errors.forbidden', 'permission_denied');
  end if;
  if pg_catalog.jsonb_typeof(v_q) <> 'object' then
    perform internal.raise_validation('integration.errors.invalidQuery', pg_catalog.jsonb_build_object('query', 'integration.errors.invalidQuery'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(v_q) k loop
    if v_key not in ('state', 'entityType', 'locale', 'search', 'limit', 'offset') then
      perform internal.raise_validation('integration.errors.invalidQuery', pg_catalog.jsonb_build_object(v_key, 'integration.errors.invalidQuery'));
    end if;
    if pg_catalog.jsonb_typeof(v_q -> v_key) = 'null' then
      continue;
    end if;
    if v_key in ('limit', 'offset') then
      if pg_catalog.jsonb_typeof(v_q -> v_key) <> 'number' then
        perform internal.raise_validation('integration.errors.invalidQuery', pg_catalog.jsonb_build_object(v_key, 'integration.errors.invalidQuery'));
      end if;
      v_n := (v_q ->> v_key)::numeric;
      if v_n <> pg_catalog.trunc(v_n) or v_n > 1000000
         or (v_key = 'limit' and (v_n < 1 or v_n > 100)) or (v_key = 'offset' and v_n < 0) then
        perform internal.raise_validation('integration.errors.invalidQuery', pg_catalog.jsonb_build_object(v_key, 'integration.errors.invalidQuery'));
      end if;
      if v_key = 'limit' then v_limit := v_n::int; else v_offset := v_n::int; end if;
    else
      if pg_catalog.jsonb_typeof(v_q -> v_key) <> 'string' then
        perform internal.raise_validation('integration.errors.invalidQuery', pg_catalog.jsonb_build_object(v_key, 'integration.errors.invalidQuery'));
      end if;
      if (v_key = 'state' and (v_q ->> v_key) not in ('missing', 'needs_review', 'reviewed', 'all'))
         or (v_key = 'entityType' and (v_q ->> v_key) not in ('announcement', 'event', 'resource', 'all'))
         or (v_key = 'locale' and (v_q ->> v_key) not in ('en', 'bg', 'all'))
         or (v_key = 'search' and pg_catalog.char_length(v_q ->> v_key) > 160) then
        perform internal.raise_validation('integration.errors.invalidQuery', pg_catalog.jsonb_build_object(v_key, 'integration.errors.invalidQuery'));
      end if;
      case v_key
        when 'state' then v_state := v_q ->> v_key;
        when 'entityType' then v_type := v_q ->> v_key;
        when 'locale' then v_locale := v_q ->> v_key;
        else v_search := v_q ->> v_key;
      end case;
    end if;
  end loop;
  v_locale := coalesce(v_locale, 'all');
  v_type := coalesce(v_type, 'all');

  with f as (
    select e.*, c.states,
           pg_catalog.row_number() over (
             order by least(internal.translation_state_rank(e.state_en), internal.translation_state_rank(e.state_bg)),
                      e.updated_at desc, e.entity_type || ':' || e.entity_id::text) as rn,
           pg_catalog.count(*) over () as total
      from internal.translation_entities() e
     cross join lateral (
       select pg_catalog.array_agg(s.st) as states
         from (values ('en', e.state_en), ('bg', e.state_bg)) s(l, st)
        where v_locale = 'all' or s.l = v_locale) c
     where e.editable
       and (v_type = 'all' or e.entity_type = v_type)
       and (internal.translation_can('translation.create', e.scope, e.chapter_id, e.chapter_ids)
            or internal.translation_can('translation.review', e.scope, e.chapter_id, e.chapter_ids))
       and (v_search = ''
            or pg_catalog.strpos(pg_catalog.lower(e.title ->> 'en'), pg_catalog.lower(v_search)) > 0
            or pg_catalog.strpos(pg_catalog.lower(e.title ->> 'bg'), pg_catalog.lower(v_search)) > 0
            or pg_catalog.strpos(e.entity_id::text, pg_catalog.lower(v_search)) > 0)
       and (v_state = 'all'
            or (v_state is null and exists (select 1 from unnest(c.states) x where x <> 'reviewed'))
            or (v_state is not null and v_state <> 'all' and v_state = any (c.states)))
  )
  select coalesce(max(f.total), 0)::int,
         coalesce(pg_catalog.jsonb_agg(internal.translation_task_of(f.entity_type, f.entity_id, f.chapter_id, f.title, f.state_en, f.state_bg, f.updated_at) order by f.rn)
                    filter (where f.rn > v_offset and f.rn <= v_offset + v_limit), '[]'::jsonb)
    into v_total, v_items
    from f;
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total);
end $$;

create function public.update_translation(p_entity_type text, p_entity_id uuid, p_locale text, p_fields jsonb,
                                          p_state text default null, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_replay boolean;
  v_c record;
  v_after record;
  v_create boolean;
  v_review boolean;
  v_keys text[];
  v_k text;
  v_val jsonb;
  v_text text;
  v_max int;
  v_err jsonb := '{}'::jsonb;
  v_new jsonb := '{}'::jsonb;
  v_unchanged boolean;
  v_prev text;
  v_state text;
  v_rid uuid := p_request_id;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('integration.errors.forbidden', 'account_inactive');
  end if;
  -- 1 validate
  if p_entity_type is null or p_entity_type not in ('announcement', 'event', 'resource') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('entityType', 'validation.selectOption'));
  end if;
  if p_locale is null or p_locale not in ('en', 'bg') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('locale', 'validation.selectOption'));
  end if;
  if p_state is not null and p_state not in ('needs_review', 'reviewed') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('state', 'validation.selectOption'));
  end if;
  v_replay := internal.translation_replay(v_uid, p_request_id, p_entity_type, p_entity_id);
  -- 2 load and lock; a missing and a hidden item answer the same
  select * into v_c from internal.translation_ctx(p_entity_type, p_entity_id, p_locale, true);
  v_create := coalesce(v_c.found and internal.translation_can('translation.create', v_c.scope, v_c.chapter_id, v_c.chapter_ids), false);
  v_review := coalesce(v_c.found and internal.translation_can('translation.review', v_c.scope, v_c.chapter_id, v_c.chapter_ids), false);
  if not coalesce(v_c.found, false) or not (v_create or v_review or internal.translation_visible(p_entity_type, p_entity_id)) then
    perform internal.raise_not_found('integration.errors.notFound');
  end if;
  -- 3 authorize
  if not v_create then
    perform internal.raise_forbidden('integration.errors.forbidden', 'permission_denied');
  end if;
  if p_state = 'reviewed' and not v_review then
    raise exception using errcode = 'PT403', message = 'integration.errors.forbidden', hint = 'permission_denied', detail = 'translation.review';
  end if;
  -- 4 state
  if not v_c.editable then
    perform internal.raise_conflict('messages.errors.notEditable');
  end if;
  -- 5 fields
  v_keys := case p_entity_type when 'announcement' then array['title', 'summary', 'body']
                               when 'event' then array['title', 'summary', 'description']
                               else array['title', 'description'] end;
  if p_fields is null or pg_catalog.jsonb_typeof(p_fields) <> 'object' then
    perform internal.raise_validation('integration.errors.invalidFields', pg_catalog.jsonb_build_object('fields', 'validation.required'));
  end if;
  for v_k in select k from pg_catalog.jsonb_object_keys(p_fields) k loop
    if not (v_k = any (v_keys)) then
      perform internal.raise_validation('integration.errors.unknownField', pg_catalog.jsonb_build_object('fields.' || v_k, 'integration.errors.unknownField'));
    end if;
  end loop;
  foreach v_k in array v_keys loop
    v_val := p_fields -> v_k;
    v_text := case when pg_catalog.jsonb_typeof(v_val) = 'string' then pg_catalog.btrim(v_val #>> '{}') else '' end;
    v_max := case v_k when 'title' then app.limit('LIMIT_TITLE') when 'summary' then 300 when 'body' then 20000
                      else case p_entity_type when 'resource' then 5000 else 20000 end end;
    if v_text = '' then
      v_err := v_err || pg_catalog.jsonb_build_object('fields.' || v_k, 'validation.required');
    elsif pg_catalog.char_length(v_text) > v_max then
      v_err := v_err || pg_catalog.jsonb_build_object('fields.' || v_k, 'validation.tooLong|' || pg_catalog.jsonb_build_object('count', v_max)::text);
    end if;
    v_new := v_new || pg_catalog.jsonb_build_object(v_k, v_text);
  end loop;
  if v_err <> '{}'::jsonb then
    perform internal.raise_validation('integration.errors.invalidFields', v_err);
  end if;
  -- 6 compute
  v_unchanged := v_new = v_c.fields;
  v_prev := v_c.state;
  v_state := coalesce(p_state, case when v_unchanged and v_prev <> 'missing' then v_prev else 'needs_review' end);
  if v_replay or (v_unchanged and v_state = v_prev) then
    return internal.translation_task(p_entity_type, p_entity_id);
  end if;
  -- 7 write the owner's columns (the mirror triggers update the ledger)
  if p_entity_type = 'announcement' then
    insert into public.post_translations as t (post_id, locale, title, summary, body, state, updated_at)
    values (p_entity_id, p_locale, v_new ->> 'title', v_new ->> 'summary', v_new ->> 'body', v_state, v_at)
    on conflict (post_id, locale) do update
      set title = excluded.title, summary = excluded.summary, body = excluded.body, state = excluded.state,
          updated_at = case when v_unchanged then t.updated_at else v_at end;
    if not v_unchanged then
      update public.posts set updated_at = v_at where id = p_entity_id;
    end if;
  elsif p_entity_type = 'event' then
    update public.events set
      title_en = case when p_locale = 'en' then v_new ->> 'title' else title_en end,
      summary_en = case when p_locale = 'en' then v_new ->> 'summary' else summary_en end,
      description_en = case when p_locale = 'en' then v_new ->> 'description' else description_en end,
      translation_status_en = case when p_locale = 'en' then v_state else translation_status_en end,
      title_bg = case when p_locale = 'bg' then v_new ->> 'title' else title_bg end,
      summary_bg = case when p_locale = 'bg' then v_new ->> 'summary' else summary_bg end,
      description_bg = case when p_locale = 'bg' then v_new ->> 'description' else description_bg end,
      translation_status_bg = case when p_locale = 'bg' then v_state else translation_status_bg end,
      updated_at = case when v_unchanged then updated_at else v_at end
     where id = p_entity_id;
  else
    update public.resources set
      title_en = case when p_locale = 'en' then v_new ->> 'title' else title_en end,
      description_en = case when p_locale = 'en' then v_new ->> 'description' else description_en end,
      translation_status_en = case when p_locale = 'en' then v_state else translation_status_en end,
      title_bg = case when p_locale = 'bg' then v_new ->> 'title' else title_bg end,
      description_bg = case when p_locale = 'bg' then v_new ->> 'description' else description_bg end,
      translation_status_bg = case when p_locale = 'bg' then v_state else translation_status_bg end,
      updated_at = case when v_unchanged then updated_at else v_at end
     where id = p_entity_id;
  end if;
  -- 8 audit (the request id goes on the first row only)
  select * into v_after from internal.translation_ctx(p_entity_type, p_entity_id, p_locale);
  if not v_unchanged or v_state = 'needs_review' then
    perform internal.translation_audit('translation.updated', p_entity_type, p_entity_id, p_locale, v_state, v_c.chapter_id, v_after.title, v_rid);
    v_rid := null;
  end if;
  if v_state = 'reviewed' and v_prev <> 'reviewed' then
    perform internal.translation_audit('translation.reviewed', p_entity_type, p_entity_id, p_locale, v_state, v_c.chapter_id, v_after.title, v_rid);
  end if;
  -- 9 return
  return internal.translation_task(p_entity_type, p_entity_id);
end $$;

create function public.mark_translation_reviewed(p_entity_type text, p_entity_id uuid, p_locale text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_c record;
  v_create boolean;
  v_review boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('integration.errors.forbidden', 'account_inactive');
  end if;
  if p_entity_type is null or p_entity_type not in ('announcement', 'event', 'resource') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('entityType', 'validation.selectOption'));
  end if;
  if p_locale is null or p_locale not in ('en', 'bg') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('locale', 'validation.selectOption'));
  end if;
  v_replay := internal.translation_replay(v_uid, p_request_id, p_entity_type, p_entity_id);
  select * into v_c from internal.translation_ctx(p_entity_type, p_entity_id, p_locale, true);
  v_create := coalesce(v_c.found and internal.translation_can('translation.create', v_c.scope, v_c.chapter_id, v_c.chapter_ids), false);
  v_review := coalesce(v_c.found and internal.translation_can('translation.review', v_c.scope, v_c.chapter_id, v_c.chapter_ids), false);
  if not coalesce(v_c.found, false) or not (v_create or v_review or internal.translation_visible(p_entity_type, p_entity_id)) then
    perform internal.raise_not_found('integration.errors.notFound');
  end if;
  if not v_review then
    perform internal.raise_forbidden('integration.errors.forbidden', 'permission_denied');
  end if;
  if not v_c.editable then
    perform internal.raise_conflict('messages.errors.notEditable');
  end if;
  if not v_c.complete then
    perform internal.raise_conflict('messages.errors.translationIncomplete');
  end if;
  if v_replay or v_c.state = 'reviewed' then
    return internal.translation_task(p_entity_type, p_entity_id);
  end if;
  -- four-eyes (proposed, open to correction by the product owner): not the last editor, unless system.manage
  if v_c.last_editor = v_uid and not app.can_anywhere('system.manage') then
    perform internal.raise_forbidden('integration.errors.selfReview', 'self_action');
  end if;
  if p_entity_type = 'announcement' then
    update public.post_translations set state = 'reviewed' where post_id = p_entity_id and locale = p_locale;
  elsif p_entity_type = 'event' then
    update public.events set
      translation_status_en = case when p_locale = 'en' then 'reviewed' else translation_status_en end,
      translation_status_bg = case when p_locale = 'bg' then 'reviewed' else translation_status_bg end
     where id = p_entity_id;
  else
    update public.resources set
      translation_status_en = case when p_locale = 'en' then 'reviewed' else translation_status_en end,
      translation_status_bg = case when p_locale = 'bg' then 'reviewed' else translation_status_bg end
     where id = p_entity_id;
  end if;
  perform internal.translation_audit('translation.reviewed', p_entity_type, p_entity_id, p_locale, 'reviewed', v_c.chapter_id, v_c.title, p_request_id);
  return internal.translation_task(p_entity_type, p_entity_id);
end $$;

revoke all on function internal.translation_audit(text, text, uuid, text, text, uuid, jsonb, uuid),
  internal.translation_replay(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.list_translation_tasks(jsonb), public.update_translation(text, uuid, text, jsonb, text, uuid),
  public.mark_translation_reviewed(text, uuid, text, uuid) from public, anon;
grant execute on function public.list_translation_tasks(jsonb), public.update_translation(text, uuid, text, jsonb, text, uuid),
  public.mark_translation_reviewed(text, uuid, text, uuid) to authenticated;
