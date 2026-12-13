-- Content (M3.1), write RPCs: input validation, create and update. Every audited RPC follows the RPC
-- pattern of …000020_errors_clock_helpers.sql: identity and idempotency, validate, load and lock,
-- authorize, state machine, write, audit (same transaction), notify, return a freshly built DTO.
-- Error codes: PT401 / PT403 (permission_denied, account_inactive, invalid_transition) / PT404 / PT409 / PT422.

-- Loads and LOCKS a post (for update) before any status is checked (finding C1: no double publish).
-- A post the caller cannot read is masked with PT404.
create function internal.post_load(p_id uuid) returns public.posts
language plpgsql security definer set search_path = '' as $$
declare
  v public.posts%rowtype;
begin
  select * into v from public.posts where id = p_id for update;
  if not found or not app.can_view_post_row(v.status, v.audience_scope, v.chapter_ids, v.audience_visibility, v.author_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return v;
end $$;

-- First error of a path wins: field -> i18n key map.
create function internal.post_err(p_err jsonb, p_path text, p_key text) returns jsonb
language sql immutable set search_path = '' as $$
  select case when p_err ? p_path then p_err else p_err || pg_catalog.jsonb_build_object(p_path, p_key) end
$$;

-- Normalized audience ids of an input: none for national and europe, unique ids in first-seen order otherwise.
create function internal.post_audience_ids(p_input jsonb) returns uuid[]
language sql stable set search_path = '' as $$
  select case when (p_input -> 'audience' ->> 'scope') in ('national', 'europe') then '{}'::uuid[]
    else coalesce((select pg_catalog.array_agg(g.u order by g.n)
                     from (select s.u, min(s.n) as n
                             from (select internal.try_uuid(e.v) as u, e.n
                                     from pg_catalog.jsonb_array_elements_text(p_input -> 'audience' -> 'chapterIds') with ordinality e(v, n)) s
                            where s.u is not null group by s.u) g), '{}'::uuid[]) end
$$;

-- Validation shared with zod (announcementInputSchema for drafts, announcementReadySchema for ready
-- content): PT422 with a field -> i18n key map, the same paths and keys as the app schemas.
--   p_ready: complete en and bg versions and every photo described (submit, publish, edits of those)
--   p_post:  null on create (photos and attachments must be empty); otherwise the post the photos belong to
--   p_files: photos must exist in storage.objects (bucket post-photos) with an allowed type and size
create function internal.post_validate(p_input jsonb, p_ready boolean, p_post uuid, p_files boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_err jsonb := '{}'::jsonb;
  v_loc text;
  v_f text;
  v_node jsonb;
  v_s text;
  v_any boolean;
  v_title_any boolean := false;
  v_limit int;
  v_a jsonb;
  v_scope text;
  v_vis text;
  v_n int;
  v_bad int;
  v_unknown int;
  v_arr jsonb;
  v_item jsonb;
  v_i int;
  v_path text;
  v_seen text[] := '{}';
  v_obj record;
  v_p text;
begin
  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'validation.invalid'));
  end if;

  -- translations ------------------------------------------------------------------------------
  if pg_catalog.jsonb_typeof(p_input -> 'translations') is distinct from 'object' then
    v_err := internal.post_err(v_err, 'translations', 'validation.required');
  else
    foreach v_loc in array array['en', 'bg'] loop
      v_node := p_input -> 'translations' -> v_loc;
      v_any := false;
      if pg_catalog.jsonb_typeof(v_node) = 'object' then
        foreach v_f in array array['title', 'summary', 'body'] loop
          if pg_catalog.jsonb_typeof(v_node -> v_f) = 'string' then
            v_s := pg_catalog.btrim(v_node ->> v_f);
            v_limit := case v_f when 'title' then app.limit('LIMIT_TITLE') when 'summary' then 300 else 20000 end;
            if v_s <> '' then
              v_any := true;
              if v_f = 'title' then v_title_any := true; end if;
            end if;
            if pg_catalog.char_length(v_s) > v_limit then
              v_err := internal.post_err(v_err, 'translations.' || v_loc || '.' || v_f,
                internal.vmsg('validation.tooLong', pg_catalog.jsonb_build_object('count', v_limit)));
            end if;
          elsif pg_catalog.jsonb_typeof(v_node -> v_f) not in ('null') and (v_node -> v_f) is not null then
            v_err := internal.post_err(v_err, 'translations.' || v_loc || '.' || v_f, 'validation.invalid');
          end if;
        end loop;
      elsif v_node is not null and pg_catalog.jsonb_typeof(v_node) <> 'null' then
        v_err := internal.post_err(v_err, 'translations.' || v_loc, 'validation.invalid');
      end if;
      if p_ready then
        if not v_any then
          v_err := internal.post_err(v_err, 'translations.' || v_loc || '.title',
            case v_loc when 'en' then 'validation.translationMissingEn' else 'validation.translationMissingBg' end);
        else
          foreach v_f in array array['title', 'summary', 'body'] loop
            if pg_catalog.btrim(coalesce(case when pg_catalog.jsonb_typeof(v_node -> v_f) = 'string' then v_node ->> v_f end, '')) = '' then
              v_err := internal.post_err(v_err, 'translations.' || v_loc || '.' || v_f, 'validation.required');
            end if;
          end loop;
        end if;
      end if;
    end loop;
    if not p_ready and not v_title_any then
      v_err := internal.post_err(v_err, 'translations.en.title', 'messages.validation.titleInOneLanguage');
    end if;
  end if;

  -- audience ----------------------------------------------------------------------------------
  v_a := p_input -> 'audience';
  if pg_catalog.jsonb_typeof(v_a) is distinct from 'object' then
    v_err := internal.post_err(v_err, 'audience', 'validation.required');
  else
    v_scope := v_a ->> 'scope';
    v_vis := v_a ->> 'visibility';
    if v_scope is null or v_scope not in ('national', 'europe', 'chapter', 'multi_chapter') then
      v_err := internal.post_err(v_err, 'audience.scope', 'validation.selectOption');
    end if;
    if v_vis is null or v_vis not in ('all_members', 'leadership') then
      v_err := internal.post_err(v_err, 'audience.visibility', 'validation.selectOption');
    end if;
    if v_scope in ('chapter', 'multi_chapter') then
      if pg_catalog.jsonb_typeof(v_a -> 'chapterIds') is distinct from 'array' then
        v_err := internal.post_err(v_err, 'audience.chapterIds', 'validation.selectOption');
      else
        select count(distinct e.v), count(*) filter (where internal.try_uuid(e.v) is null),
               count(*) filter (where internal.try_uuid(e.v) is not null
                                  and not exists (select 1 from public.chapters c where c.id = internal.try_uuid(e.v)))
          into v_n, v_bad, v_unknown
          from pg_catalog.jsonb_array_elements_text(v_a -> 'chapterIds') e(v);
        if v_scope = 'chapter' and v_n <> 1 then
          v_err := internal.post_err(v_err, 'audience.chapterIds', 'validation.selectOption');
        elsif v_scope = 'multi_chapter' and v_n < 2 then
          v_err := internal.post_err(v_err, 'audience.chapterIds', internal.vmsg('validation.selectAtLeast', '{"count":2}'::jsonb));
        end if;
        if v_bad > 0 or v_unknown > 0 then
          v_err := internal.post_err(v_err, 'audience.chapterIds', 'messages.validation.unknownChapter');
        end if;
      end if;
    end if;
  end if;

  -- flags -------------------------------------------------------------------------------------
  if p_input ? 'pinned' and pg_catalog.jsonb_typeof(p_input -> 'pinned') not in ('boolean', 'null') then
    v_err := internal.post_err(v_err, 'pinned', 'validation.invalid');
  end if;
  if p_input ? 'publicMirror' and pg_catalog.jsonb_typeof(p_input -> 'publicMirror') not in ('boolean', 'null') then
    v_err := internal.post_err(v_err, 'publicMirror', 'validation.invalid');
  end if;
  if (p_input ->> 'publicMirror') = 'true' and v_vis is distinct from 'all_members' then
    v_err := internal.post_err(v_err, 'publicMirror', 'messages.validation.publicNeedsAllMembers');
  end if;

  -- attachments (metadata only) ---------------------------------------------------------------
  v_arr := coalesce(p_input -> 'attachments', '[]'::jsonb);
  if pg_catalog.jsonb_typeof(v_arr) <> 'array' then
    v_err := internal.post_err(v_err, 'attachments', 'validation.invalid');
  else
    if pg_catalog.jsonb_array_length(v_arr) > 10 then
      v_err := internal.post_err(v_err, 'attachments', internal.vmsg('validation.selectAtMost', '{"count":10}'::jsonb));
    elsif p_post is null and pg_catalog.jsonb_array_length(v_arr) > 0 then
      v_err := internal.post_err(v_err, 'attachments', internal.vmsg('validation.selectAtMost', '{"count":0}'::jsonb));
    end if;
    for v_i in 0 .. least(pg_catalog.jsonb_array_length(v_arr), 10) - 1 loop
      v_item := v_arr -> v_i;
      v_p := 'attachments.' || v_i;
      if pg_catalog.jsonb_typeof(v_item) <> 'object' then
        v_err := internal.post_err(v_err, v_p, 'validation.invalid');
        continue;
      end if;
      if pg_catalog.jsonb_typeof(v_item -> 'id') is distinct from 'string' or pg_catalog.btrim(v_item ->> 'id') = '' then
        v_err := internal.post_err(v_err, v_p || '.id', 'validation.required');
      elsif pg_catalog.char_length(v_item ->> 'id') > 100 then
        v_err := internal.post_err(v_err, v_p || '.id', internal.vmsg('validation.tooLong', '{"count":100}'::jsonb));
      end if;
      if pg_catalog.jsonb_typeof(v_item -> 'name') is distinct from 'string' or pg_catalog.btrim(v_item ->> 'name') = '' then
        v_err := internal.post_err(v_err, v_p || '.name', 'validation.required');
      elsif pg_catalog.char_length(pg_catalog.btrim(v_item ->> 'name')) > 200 then
        v_err := internal.post_err(v_err, v_p || '.name', internal.vmsg('validation.tooLong', '{"count":200}'::jsonb));
      end if;
      if (v_item ->> 'fileType') is null or (v_item ->> 'fileType') not in ('pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'svg', 'zip', 'mp4', 'txt') then
        v_err := internal.post_err(v_err, v_p || '.fileType', 'validation.selectOption');
      end if;
      if pg_catalog.jsonb_typeof(v_item -> 'size') is distinct from 'number' or (v_item ->> 'size')::numeric <> pg_catalog.trunc((v_item ->> 'size')::numeric) then
        v_err := internal.post_err(v_err, v_p || '.size', 'validation.invalidNumber');
      elsif (v_item ->> 'size')::numeric < 1 then
        v_err := internal.post_err(v_err, v_p || '.size', internal.vmsg('validation.tooSmall', '{"count":1}'::jsonb));
      elsif (v_item ->> 'size')::numeric > 524288000 then
        v_err := internal.post_err(v_err, v_p || '.size', internal.vmsg('validation.tooBig', '{"count":524288000}'::jsonb));
      end if;
    end loop;
  end if;

  -- related ids -------------------------------------------------------------------------------
  v_arr := coalesce(p_input -> 'relatedIds', '[]'::jsonb);
  if pg_catalog.jsonb_typeof(v_arr) <> 'array' then
    v_err := internal.post_err(v_err, 'relatedIds', 'validation.invalid');
  elsif pg_catalog.jsonb_array_length(v_arr) > 10 then
    v_err := internal.post_err(v_err, 'relatedIds', internal.vmsg('validation.selectAtMost', '{"count":10}'::jsonb));
  end if;

  -- photos ------------------------------------------------------------------------------------
  v_arr := coalesce(p_input -> 'photos', '[]'::jsonb);
  if pg_catalog.jsonb_typeof(v_arr) <> 'array' then
    v_err := internal.post_err(v_err, 'photos', 'validation.invalid');
  else
    if pg_catalog.jsonb_array_length(v_arr) > 6 then
      v_err := internal.post_err(v_err, 'photos', internal.vmsg('validation.selectAtMost', '{"count":6}'::jsonb));
    elsif p_post is null and pg_catalog.jsonb_array_length(v_arr) > 0 then
      v_err := internal.post_err(v_err, 'photos', internal.vmsg('validation.selectAtMost', '{"count":0}'::jsonb));
    end if;
    for v_i in 0 .. least(pg_catalog.jsonb_array_length(v_arr), 6) - 1 loop
      v_item := v_arr -> v_i;
      v_p := 'photos.' || v_i;
      if pg_catalog.jsonb_typeof(v_item) <> 'object' then
        v_err := internal.post_err(v_err, v_p, 'validation.invalid');
        continue;
      end if;
      if p_post is null then
        continue;
      end if;
      if internal.try_uuid(v_item ->> 'id') is null then
        v_err := internal.post_err(v_err, v_p || '.id', 'validation.invalid');
      elsif exists (select 1 from public.post_photos x where x.id = internal.try_uuid(v_item ->> 'id') and x.post_id <> p_post) then
        v_err := internal.post_err(v_err, v_p || '.id', 'messages.validation.photoInvalid');
      end if;
      v_path := case when pg_catalog.jsonb_typeof(v_item -> 'storagePath') = 'string' then v_item ->> 'storagePath' end;
      if v_path is null or v_path !~ ('^' || p_post::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
         or v_path = any (v_seen) then
        v_err := internal.post_err(v_err, v_p || '.storagePath', 'messages.validation.photoInvalid');
      else
        v_seen := v_seen || v_path;
        if p_files then
          select o.metadata ->> 'mimetype' as mime, (o.metadata ->> 'size')::bigint as size into v_obj
            from storage.objects o where o.bucket_id = 'post-photos' and o.name = v_path;
          if not found or v_obj.mime is null or v_obj.mime not in ('image/jpeg', 'image/png', 'image/webp') then
            v_err := internal.post_err(v_err, v_p || '.storagePath', 'messages.validation.photoInvalid');
          elsif v_obj.size is null or v_obj.size < 1 then
            v_err := internal.post_err(v_err, v_p || '.storagePath', 'messages.validation.photoInvalid');
          elsif v_obj.size > 3145728 then
            v_err := internal.post_err(v_err, v_p || '.storagePath', 'messages.validation.photoTooLarge');
          end if;
        end if;
      end if;
      foreach v_f in array array['width', 'height'] loop
        if pg_catalog.jsonb_typeof(v_item -> v_f) is distinct from 'number' or (v_item ->> v_f)::numeric <> pg_catalog.trunc((v_item ->> v_f)::numeric) then
          v_err := internal.post_err(v_err, v_p || '.' || v_f, 'validation.invalidNumber');
        elsif (v_item ->> v_f)::numeric < 1 then
          v_err := internal.post_err(v_err, v_p || '.' || v_f, internal.vmsg('validation.tooSmall', '{"count":1}'::jsonb));
        elsif (v_item ->> v_f)::numeric > 4000 then
          v_err := internal.post_err(v_err, v_p || '.' || v_f, internal.vmsg('validation.tooBig', '{"count":4000}'::jsonb));
        end if;
      end loop;
      foreach v_loc in array array['en', 'bg'] loop
        v_s := case when pg_catalog.jsonb_typeof(v_item -> 'alt' -> v_loc) = 'string' then pg_catalog.btrim(v_item -> 'alt' ->> v_loc) else '' end;
        if pg_catalog.char_length(v_s) > 250 then
          v_err := internal.post_err(v_err, v_p || '.alt.' || v_loc, internal.vmsg('validation.tooLong', '{"count":250}'::jsonb));
        elsif p_ready and v_s = '' then
          v_err := internal.post_err(v_err, v_p || '.alt.' || v_loc, 'messages.validation.photoDescriptionRequired');
        end if;
      end loop;
    end loop;
  end if;

  if v_err <> '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', v_err);
  end if;
end $$;

-- Writes translations, photos, attachments and related ids from a validated input. The translation
-- state follows computeTranslationStatus: incomplete = missing; unchanged text keeps its state; changed
-- text is reviewed when the editor may review translations in scope, else needs_review.
create function internal.post_write_children(p_post uuid, p_input jsonb, p_actor uuid, p_can_review boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_loc text;
  v_node jsonb;
  v_title text;
  v_summary text;
  v_body text;
  v_old public.post_translations%rowtype;
  v_found boolean;
  v_state text;
  v_at timestamptz := internal.now();
begin
  foreach v_loc in array array['en', 'bg'] loop
    v_node := p_input -> 'translations' -> v_loc;
    v_title := pg_catalog.btrim(coalesce(case when pg_catalog.jsonb_typeof(v_node -> 'title') = 'string' then v_node ->> 'title' end, ''));
    v_summary := pg_catalog.btrim(coalesce(case when pg_catalog.jsonb_typeof(v_node -> 'summary') = 'string' then v_node ->> 'summary' end, ''));
    v_body := pg_catalog.btrim(coalesce(case when pg_catalog.jsonb_typeof(v_node -> 'body') = 'string' then v_node ->> 'body' end, ''));
    select * into v_old from public.post_translations where post_id = p_post and locale = v_loc;
    v_found := found;
    if v_title = '' and v_summary = '' and v_body = '' then
      delete from public.post_translations where post_id = p_post and locale = v_loc;
    else
      v_state := case
        when v_title = '' or v_summary = '' or v_body = '' then 'missing'
        when v_found and v_old.state <> 'missing' and v_old.title = v_title and v_old.summary = v_summary and v_old.body = v_body then v_old.state
        when p_can_review then 'reviewed'
        else 'needs_review' end;
      insert into public.post_translations as t (post_id, locale, title, summary, body, state, updated_at)
      values (p_post, v_loc, v_title, v_summary, v_body, v_state, v_at)
      on conflict (post_id, locale) do update
        set title = excluded.title, summary = excluded.summary, body = excluded.body, state = excluded.state, updated_at = excluded.updated_at
        where (t.title, t.summary, t.body, t.state) is distinct from (excluded.title, excluded.summary, excluded.body, excluded.state);
    end if;
  end loop;

  -- photos: dropped ones lose their rows; kept ones are upserted in the given order
  delete from public.post_photos ph
   where ph.post_id = p_post
     and ph.id not in (select internal.try_uuid(x.v ->> 'id') from pg_catalog.jsonb_array_elements(coalesce(p_input -> 'photos', '[]'::jsonb)) x(v)
                        where internal.try_uuid(x.v ->> 'id') is not null);
  insert into public.post_photos as ph (id, post_id, position, storage_path, mime_type, size_bytes, width, height, alt_en, alt_bg)
  select internal.try_uuid(x.v ->> 'id'), p_post, (x.n - 1)::int, x.v ->> 'storagePath',
         o.metadata ->> 'mimetype', (o.metadata ->> 'size')::int,
         (x.v ->> 'width')::int, (x.v ->> 'height')::int,
         pg_catalog.btrim(coalesce(x.v -> 'alt' ->> 'en', '')), pg_catalog.btrim(coalesce(x.v -> 'alt' ->> 'bg', ''))
    from pg_catalog.jsonb_array_elements(coalesce(p_input -> 'photos', '[]'::jsonb)) with ordinality x(v, n)
    join storage.objects o on o.bucket_id = 'post-photos' and o.name = x.v ->> 'storagePath'
  on conflict (id) do update
    set position = excluded.position, storage_path = excluded.storage_path, mime_type = excluded.mime_type,
        size_bytes = excluded.size_bytes, width = excluded.width, height = excluded.height,
        alt_en = excluded.alt_en, alt_bg = excluded.alt_bg;

  -- attachments (metadata only): replaced as a list; a client id that is not a free uuid gets a new one
  delete from public.post_attachments where post_id = p_post;
  insert into public.post_attachments (id, post_id, position, name, file_type, size_bytes)
  select case when internal.try_uuid(x.v ->> 'id') is not null
                   and not exists (select 1 from public.post_attachments a where a.id = internal.try_uuid(x.v ->> 'id'))
              then internal.try_uuid(x.v ->> 'id') else extensions.gen_random_uuid() end,
         p_post, (x.n - 1)::int, pg_catalog.btrim(x.v ->> 'name'), x.v ->> 'fileType', (x.v ->> 'size')::bigint
    from pg_catalog.jsonb_array_elements(coalesce(p_input -> 'attachments', '[]'::jsonb)) with ordinality x(v, n);

  -- related ids: deduplicated, no self link, only posts that exist and that the actor can see (finding C4)
  delete from public.post_related where post_id = p_post;
  insert into public.post_related (post_id, related_post_id, position)
  select p_post, r.id, (row_number() over (order by r.n) - 1)::int
    from (select s.u as id, min(s.n) as n
            from (select internal.try_uuid(e.v) as u, e.n
                    from pg_catalog.jsonb_array_elements_text(coalesce(p_input -> 'relatedIds', '[]'::jsonb)) with ordinality e(v, n)) s
           where s.u is not null group by s.u) r
    join public.posts q on q.id = r.id
   where r.id <> p_post
     and app.can_view_post_row(q.status, q.audience_scope, q.chapter_ids, q.audience_visibility, q.author_id)
   order by r.n
   limit 10;
end $$;

-- ---------------------------------------------------------------------------------------------
-- create_post
-- ---------------------------------------------------------------------------------------------
create function public.create_post(p_input jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_replay boolean;
  v_id uuid;
  v_scope text;
  v_vis text;
  v_ids uuid[];
  v_chapter uuid;
  v_target jsonb;
  v_pinned boolean;
  v_req boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.created');
  perform internal.post_validate(p_input, false, null, false);
  v_scope := p_input -> 'audience' ->> 'scope';
  v_vis := p_input -> 'audience' ->> 'visibility';
  v_ids := internal.post_audience_ids(p_input);
  v_chapter := case when v_scope = 'chapter' then v_ids[1] end;
  v_pinned := coalesce((p_input ->> 'pinned')::boolean, false);
  v_req := coalesce((p_input ->> 'publicMirror')::boolean, false);
  if not app.can_post('post.create', v_scope, v_ids) or (v_pinned and not app.can_post('post.publish', v_scope, v_ids)) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    select a.entity_id::uuid into v_id from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id;
    return internal.post_json(v_id, v_uid);
  end if;
  v_target := internal.post_target(v_scope, v_ids, v_chapter);
  v_id := extensions.gen_random_uuid();
  insert into public.posts (id, status, audience_scope, audience_visibility, chapter_ids, chapter_id, pinned, author_id,
                            public_requested, created_at, updated_at)
  values (v_id, 'draft', v_scope, v_vis, v_ids, v_chapter, v_pinned, v_uid, v_req, v_at, v_at);
  perform internal.post_write_children(v_id, p_input, v_uid, internal.can_for(v_uid, 'translation.review', v_target, v_at));
  perform internal.audit_append('post.created', 'announcement', v_id::text, v_chapter, null, 'messages.audit.postCreated',
    pg_catalog.jsonb_build_object('title', internal.post_title(v_id)),
    pg_catalog.jsonb_build_object('status', 'draft', 'audience', v_scope), null, false, p_request_id);
  return internal.post_json(v_id, v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- update_post
-- ---------------------------------------------------------------------------------------------
create function public.update_post(p_id uuid, p_input jsonb, p_expected_updated_at timestamptz default null, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_post public.posts%rowtype;
  v_replay boolean;
  v_scope text;
  v_vis text;
  v_ids uuid[];
  v_chapter uuid;
  v_target jsonb;
  v_pinned boolean;
  v_req boolean;
  v_fp text;
  v_before jsonb;
  v_after jsonb;
  v_fields text[] := '{}';
  v_k text;
  v_signer uuid;
  v_prev_state text;
  v_now_state text;
  v_row public.posts%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'post.updated');
  v_post := internal.post_load(p_id);
  if v_post.status = 'archived' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  if not internal.post_can_edit(v_uid, v_post.status, internal.post_target(v_post.audience_scope, v_post.chapter_ids, v_post.chapter_id)) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.post_json(p_id, v_uid);
  end if;
  -- finding C3: last write wins is not allowed; the caller names the version it edited
  if p_expected_updated_at is not null
     and pg_catalog.date_trunc('milliseconds', v_post.updated_at) <> pg_catalog.date_trunc('milliseconds', p_expected_updated_at) then
    perform internal.raise_conflict('postsDb.errors.stale');
  end if;
  perform internal.post_validate(p_input, v_post.status <> 'draft', p_id, true);
  v_scope := p_input -> 'audience' ->> 'scope';
  v_vis := p_input -> 'audience' ->> 'visibility';
  v_ids := internal.post_audience_ids(p_input);
  v_chapter := case when v_scope = 'chapter' then v_ids[1] end;
  v_pinned := coalesce((p_input ->> 'pinned')::boolean, false);
  v_req := coalesce((p_input ->> 'publicMirror')::boolean, false);
  if (v_scope, v_vis, v_ids) is distinct from (v_post.audience_scope, v_post.audience_visibility, v_post.chapter_ids)
     and not app.can_post('post.create', v_scope, v_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_pinned is distinct from v_post.pinned and not app.can_post('post.publish', v_scope, v_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_target := internal.post_target(v_scope, v_ids, v_chapter);
  v_fp := internal.post_fingerprint(p_id);
  v_before := internal.post_input(p_id);
  v_prev_state := case when not v_post.public_requested then 'off' when v_post.public_approved_by is not null then 'approved' else 'awaiting_adult' end;

  update public.posts
     set audience_scope = v_scope, audience_visibility = v_vis, chapter_ids = v_ids, chapter_id = v_chapter,
         pinned = v_pinned, public_requested = v_req,
         public_approved_by = case when v_req then public_approved_by else null end,
         public_approved_at = case when v_req then public_approved_at else null end,
         updated_at = v_at
   where id = p_id;
  perform internal.post_write_children(p_id, p_input, v_uid, internal.can_for(v_uid, 'translation.review', v_target, v_at));

  -- a change to what the public page shows needs a fresh sign-off (an adult's, for a younger author)
  if v_post.status = 'published' and internal.post_fingerprint(p_id) <> v_fp then
    v_signer := case when v_req then internal.public_signoff_by(v_uid, v_post.author_id, app.can_post('post.approve', v_scope, v_ids)) end;
    update public.posts
       set public_approved_by = v_signer, public_approved_at = case when v_signer is null then null else v_at end
     where id = p_id;
    if v_signer is not null then
      perform internal.post_assign_slug(p_id);
    end if;
  end if;

  v_after := internal.post_input(p_id);
  foreach v_k in array array['audience', 'pinned', 'attachments', 'relatedIds', 'photos', 'publicMirror'] loop
    if v_before -> v_k is distinct from v_after -> v_k then
      v_fields := v_fields || v_k;
    end if;
  end loop;
  foreach v_k in array array['en', 'bg'] loop
    if v_before -> 'translations' -> v_k is distinct from v_after -> 'translations' -> v_k then
      v_fields := v_fields || ('translations.' || v_k);
    end if;
  end loop;

  select * into v_row from public.posts where id = p_id;
  perform internal.audit_append('post.updated', 'announcement', p_id::text, v_chapter, null, 'messages.audit.postUpdated',
    pg_catalog.jsonb_build_object('title', internal.post_title(p_id)),
    pg_catalog.jsonb_build_object('status', v_row.status, 'audience', v_scope, 'fields', pg_catalog.to_jsonb(v_fields)),
    null, false, p_request_id);

  v_now_state := case when not v_row.public_requested then 'off' when v_row.public_approved_by is not null then 'approved' else 'awaiting_adult' end;
  if v_row.status = 'published' and v_now_state = 'awaiting_adult' and v_prev_state <> 'awaiting_adult' then
    perform internal.notify_users(internal.post_public_approvers(p_id), 'approvals', 'messages.notifications.postPublicSignOff',
      pg_catalog.jsonb_build_object('title', internal.post_title(p_id), 'author', internal.member_name(v_row.author_id)),
      pg_catalog.jsonb_build_object('to', '/content/' || p_id::text || '/edit', 'entityType', 'announcement', 'entityId', p_id),
      v_uid);
  end if;
  return internal.post_json(p_id, v_uid);
end $$;

revoke all on function internal.post_load(uuid), internal.post_err(jsonb, text, text), internal.post_audience_ids(jsonb),
  internal.post_validate(jsonb, boolean, uuid, boolean), internal.post_write_children(uuid, jsonb, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.create_post(jsonb, uuid), public.update_post(uuid, jsonb, timestamptz, uuid) from public, anon;
grant execute on function public.create_post(jsonb, uuid), public.update_post(uuid, jsonb, timestamptz, uuid) to authenticated;
