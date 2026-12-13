-- Comms: the audit read RPCs. Reads are gated by audit.read.chapter (rows of those chapters) and
-- audit.read.national (rows without a chapter). There is no manager branch: entity history is
-- sysadmin-only in M3 (open to correction by the product owner).

-- Pure scope predicate over explicit arguments, so the chapter filter is unit-testable.
create function internal.audit_scope_ok(p_chapters uuid[], p_national boolean, p_chapter uuid) returns boolean
language sql immutable set search_path = '' as $$
  select case when p_chapter is null then coalesce(p_national, false)
              else coalesce(p_chapter = any (p_chapters), false) end
$$;

-- AuditLogEntryView: {id, at, actorId, actorRole, action, entityType, entityId, chapterId, scope,
-- summary, metadata, actor}. actor is person_ref (never contact data).
create function internal.audit_entry_json(p_row public.audit_log) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p_row.seq::text, 'at', internal.iso(p_row.at), 'actorId', p_row.actor_id, 'actorRole', p_row.actor_role,
    'action', p_row.action, 'entityType', p_row.entity_type, 'entityId', coalesce(p_row.entity_id, ''),
    'chapterId', p_row.chapter_id, 'scope', coalesce(p_row.actor_scope, 'self'),
    'summary', p_row.summary, 'metadata', p_row.metadata,
    'actor', case when p_row.actor_id is null then null else internal.person_ref(p_row.actor_id) end)
$$;

-- Rows in the caller's scope that match the filters of an audit query.
create function internal.audit_query_rows(p_query jsonb, p_chapters uuid[], p_national boolean)
returns setof public.audit_log
language plpgsql stable security definer set search_path = '' as $$
declare
  q jsonb := coalesce(p_query, '{}'::jsonb);
  v_search text;
  v_action text;
  v_type text;
  v_actor uuid;
  v_from timestamptz;
  v_to timestamptz;
  v_has_chapter boolean;
  v_chapter uuid;
begin
  if pg_catalog.jsonb_typeof(q) <> 'object' then
    perform internal.raise_validation('comms.errors.invalidQuery', pg_catalog.jsonb_build_object('query', 'object'));
  end if;
  v_search := pg_catalog.lower(nullif(pg_catalog.btrim(q ->> 'search'), ''));
  v_action := nullif(q ->> 'action', '');
  v_type := nullif(q ->> 'entityType', '');
  if v_type = 'all' then
    v_type := null;
  end if;
  if nullif(q ->> 'actorId', '') is not null then
    v_actor := internal.try_uuid(q ->> 'actorId');
    if v_actor is null then
      perform internal.raise_validation('comms.errors.invalidQuery', pg_catalog.jsonb_build_object('actorId', 'invalid'));
    end if;
  end if;
  if nullif(q ->> 'from', '') is not null then
    v_from := internal.try_timestamptz(q ->> 'from');
    if v_from is null then
      perform internal.raise_validation('comms.errors.invalidQuery', pg_catalog.jsonb_build_object('from', 'invalid'));
    end if;
  end if;
  if nullif(q ->> 'to', '') is not null then
    v_to := internal.try_timestamptz(q ->> 'to');
    if v_to is null then
      perform internal.raise_validation('comms.errors.invalidQuery', pg_catalog.jsonb_build_object('to', 'invalid'));
    end if;
  end if;
  v_has_chapter := q ? 'chapterId';
  if v_has_chapter and pg_catalog.jsonb_typeof(q -> 'chapterId') <> 'null' then
    v_chapter := internal.try_uuid(q ->> 'chapterId');
    if v_chapter is null then
      perform internal.raise_validation('comms.errors.invalidQuery', pg_catalog.jsonb_build_object('chapterId', 'invalid'));
    end if;
  end if;
  return query
  select l.* from public.audit_log l
   where internal.audit_scope_ok(p_chapters, p_national, l.chapter_id)
     and (v_action is null
          or (case when right(v_action, 1) = '.' then pg_catalog.left(l.action, pg_catalog.char_length(v_action)) = v_action
                   else l.action = v_action end))
     and (v_type is null or l.entity_type = v_type)
     and (v_actor is null or l.actor_id = v_actor)
     and (v_from is null or l.at >= v_from)
     and (v_to is null or l.at <= v_to)
     and (not v_has_chapter or (v_chapter is null and l.chapter_id is null) or l.chapter_id = v_chapter)
     and (v_search is null or pg_catalog.strpos(pg_catalog.lower((l.summary ->> 'key') || ' ' || coalesce((l.summary -> 'params')::text, '')), v_search) > 0);
end $$;

create function public.audit_list(p_query jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapters uuid[];
  v_national boolean;
  v_page int;
  v_size int;
  v_total int;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_chapters := app.chapters_for('audit.read.chapter');
  v_national := app.holds_national('audit.read.national');
  if coalesce(pg_catalog.cardinality(v_chapters), 0) = 0 and not v_national then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_page := greatest(coalesce(case when (p_query ->> 'page') ~ '^[0-9]{1,6}$' then (p_query ->> 'page')::int end, 1), 1);
  v_size := least(greatest(coalesce(case when (p_query ->> 'pageSize') ~ '^[0-9]{1,6}$' then (p_query ->> 'pageSize')::int end, 25), 1), 100);
  select count(*)::int into v_total from internal.audit_query_rows(p_query, v_chapters, v_national);
  return pg_catalog.jsonb_build_object(
    'items', coalesce((
      select pg_catalog.jsonb_agg(internal.audit_entry_json(r) order by r.at desc, r.seq desc)
        from (select * from internal.audit_query_rows(p_query, v_chapters, v_national) x
               order by x.at desc, x.seq desc limit v_size offset (v_page - 1) * v_size) r), '[]'::jsonb),
    'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;

-- History of one entity. Same gate and scope as audit_list; without permission: [] (no leak).
create function public.audit_for_entity(p_entity_type text, p_entity_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapters uuid[];
  v_national boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    return '[]'::jsonb;
  end if;
  v_chapters := app.chapters_for('audit.read.chapter');
  v_national := app.holds_national('audit.read.national');
  if coalesce(pg_catalog.cardinality(v_chapters), 0) = 0 and not v_national then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(internal.audit_entry_json(r) order by r.at desc, r.seq desc)
      from (select l.* from public.audit_log l
             where l.entity_type = p_entity_type and l.entity_id = p_entity_id
               and internal.audit_scope_ok(v_chapters, v_national, l.chapter_id)
             order by l.at desc, l.seq desc limit 500) r), '[]'::jsonb);
end $$;

-- Entries by or about a member (actor_id or subject_user_id). Same gate; [] without permission.
create function public.audit_for_member(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapters uuid[];
  v_national boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    return '[]'::jsonb;
  end if;
  v_chapters := app.chapters_for('audit.read.chapter');
  v_national := app.holds_national('audit.read.national');
  if coalesce(pg_catalog.cardinality(v_chapters), 0) = 0 and not v_national then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(internal.audit_entry_json(r) order by r.at desc, r.seq desc)
      from (select l.* from public.audit_log l
             where (l.actor_id = p_user_id or l.subject_user_id = p_user_id)
               and internal.audit_scope_ok(v_chapters, v_national, l.chapter_id)
             order by l.at desc, l.seq desc limit 500) r), '[]'::jsonb);
end $$;

-- Export: the same filters as audit_list, at most 5000 rows, no stored file (the client builds the
-- CSV). National audit readers only; audited as audit.exported with the filter keys and the row count.
create function public.audit_export(p_query jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapters uuid[];
  v_items jsonb;
  v_count int;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.holds_national('audit.read.national') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_chapters := app.chapters_for('audit.read.chapter');
  select coalesce(pg_catalog.jsonb_agg(internal.audit_entry_json(r) order by r.at desc, r.seq desc), '[]'::jsonb),
         count(*)::int
    into v_items, v_count
    from (select * from internal.audit_query_rows(p_query, v_chapters, true) x
           order by x.at desc, x.seq desc limit 5000) r;
  perform internal.audit_append('audit.exported', 'audit', null, null, null,
    'comms.audit.auditExported', pg_catalog.jsonb_build_object('count', v_count),
    pg_catalog.jsonb_build_object(
      'filterKeys', coalesce((select pg_catalog.jsonb_agg(k order by k) from pg_catalog.jsonb_object_keys(
                       case when pg_catalog.jsonb_typeof(coalesce(p_query, '{}'::jsonb)) = 'object' then coalesce(p_query, '{}'::jsonb) else '{}'::jsonb end) k), '[]'::jsonb),
      'rowCount', v_count));
  return v_items;
end $$;

revoke all on function internal.audit_scope_ok(uuid[], boolean, uuid), internal.audit_entry_json(public.audit_log),
  internal.audit_query_rows(jsonb, uuid[], boolean) from public, anon, authenticated;
revoke all on function public.audit_list(jsonb), public.audit_for_entity(text, text), public.audit_for_member(uuid),
  public.audit_export(jsonb) from public, anon;
grant execute on function public.audit_list(jsonb), public.audit_for_entity(text, text), public.audit_for_member(uuid),
  public.audit_export(jsonb) to authenticated;
