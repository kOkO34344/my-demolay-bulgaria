-- Content (M3.1), translation RPCs. The only writers of post_translations outside create_post and
-- update_post. They write the translation, touch the post and audit with entity 'announcement', so the
-- require_audit guard accepts both the row writes and the trigger-driven clearing of the public
-- sign-off (finding C2). The translation-review feature (translation_reviews, tasks) belongs to M3.7.

create function public.set_post_translation(
  p_post_id uuid, p_locale text, p_title text, p_summary text, p_body text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_post public.posts%rowtype;
  v_replay boolean;
  v_err jsonb := '{}'::jsonb;
  v_title text := pg_catalog.btrim(coalesce(p_title, ''));
  v_summary text := pg_catalog.btrim(coalesce(p_summary, ''));
  v_body text := pg_catalog.btrim(coalesce(p_body, ''));
  v_old public.post_translations%rowtype;
  v_found boolean;
  v_review boolean;
  v_state text;
  v_f text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'translation.updated');
  if p_locale is null or p_locale not in ('en', 'bg') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('locale', 'validation.selectOption'));
  end if;
  if pg_catalog.char_length(v_title) > app.limit('LIMIT_TITLE') then
    v_err := internal.post_err(v_err, 'title', internal.vmsg('validation.tooLong', pg_catalog.jsonb_build_object('count', app.limit('LIMIT_TITLE'))));
  end if;
  if pg_catalog.char_length(v_summary) > 300 then
    v_err := internal.post_err(v_err, 'summary', internal.vmsg('validation.tooLong', '{"count":300}'::jsonb));
  end if;
  if pg_catalog.char_length(v_body) > 20000 then
    v_err := internal.post_err(v_err, 'body', internal.vmsg('validation.tooLong', '{"count":20000}'::jsonb));
  end if;
  if v_err <> '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', v_err);
  end if;
  v_post := internal.post_load(p_post_id);
  v_review := app.can_post('translation.review', v_post.audience_scope, v_post.chapter_ids);
  if not (v_review or app.can_post('translation.create', v_post.audience_scope, v_post.chapter_ids)) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_post.status = 'archived' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  if v_replay then
    return internal.post_json(p_post_id, v_uid);
  end if;
  -- blanking a field of a submitted or published post would make it incomplete
  if v_post.status in ('submitted', 'published') then
    foreach v_f in array array['title', 'summary', 'body'] loop
      if (case v_f when 'title' then v_title when 'summary' then v_summary else v_body end) = '' then
        v_err := internal.post_err(v_err, 'translations.' || p_locale || '.' || v_f, 'validation.required');
      end if;
    end loop;
    if v_err <> '{}'::jsonb then
      perform internal.raise_validation('dbCore.errors.invalidInput', v_err);
    end if;
  end if;
  select * into v_old from public.post_translations where post_id = p_post_id and locale = p_locale;
  v_found := found;
  if v_title = '' and v_summary = '' and v_body = '' then
    delete from public.post_translations where post_id = p_post_id and locale = p_locale;
  else
    v_state := case
      when v_title = '' or v_summary = '' or v_body = '' then 'missing'
      when v_found and v_old.state <> 'missing' and v_old.title = v_title and v_old.summary = v_summary and v_old.body = v_body then v_old.state
      when v_review then 'reviewed'
      else 'needs_review' end;
    insert into public.post_translations as t (post_id, locale, title, summary, body, state, updated_at)
    values (p_post_id, p_locale, v_title, v_summary, v_body, v_state, v_at)
    on conflict (post_id, locale) do update
      set title = excluded.title, summary = excluded.summary, body = excluded.body, state = excluded.state, updated_at = excluded.updated_at;
  end if;
  update public.posts set updated_at = v_at where id = p_post_id;
  perform internal.audit_append('translation.updated', 'announcement', p_post_id::text, v_post.chapter_id, null,
    case p_locale when 'en' then 'messages.audit.translationUpdatedEn' else 'messages.audit.translationUpdatedBg' end,
    pg_catalog.jsonb_build_object('title', internal.post_title(p_post_id)),
    pg_catalog.jsonb_build_object('status', v_post.status, 'audience', v_post.audience_scope, 'locale', p_locale),
    null, false, p_request_id);
  return internal.post_json(p_post_id, v_uid);
end $$;

create function public.review_post_translation(p_post_id uuid, p_locale text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_at timestamptz := internal.now();
  v_post public.posts%rowtype;
  v_replay boolean;
  v_old public.post_translations%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'translation.reviewed');
  if p_locale is null or p_locale not in ('en', 'bg') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('locale', 'validation.selectOption'));
  end if;
  v_post := internal.post_load(p_post_id);
  if not app.can_post('translation.review', v_post.audience_scope, v_post.chapter_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_post.status = 'archived' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  if v_replay then
    return internal.post_json(p_post_id, v_uid);
  end if;
  select * into v_old from public.post_translations where post_id = p_post_id and locale = p_locale;
  if not found or v_old.title = '' or v_old.summary = '' or v_old.body = '' then
    perform internal.raise_validation('dbCore.errors.invalidInput',
      pg_catalog.jsonb_build_object('translations.' || p_locale || '.title',
        case p_locale when 'en' then 'validation.translationMissingEn' else 'validation.translationMissingBg' end));
  end if;
  update public.post_translations set state = 'reviewed', updated_at = v_at where post_id = p_post_id and locale = p_locale;
  update public.posts set updated_at = v_at where id = p_post_id;
  perform internal.audit_append('translation.reviewed', 'announcement', p_post_id::text, v_post.chapter_id, null,
    case p_locale when 'en' then 'messages.audit.translationReviewedEn' else 'messages.audit.translationReviewedBg' end,
    pg_catalog.jsonb_build_object('title', internal.post_title(p_post_id)),
    pg_catalog.jsonb_build_object('status', v_post.status, 'audience', v_post.audience_scope, 'locale', p_locale),
    null, false, p_request_id);
  return internal.post_json(p_post_id, v_uid);
end $$;

revoke all on function public.set_post_translation(uuid, text, text, text, text, uuid), public.review_post_translation(uuid, text, uuid)
  from public, anon;
grant execute on function public.set_post_translation(uuid, text, text, text, text, uuid), public.review_post_translation(uuid, text, uuid)
  to authenticated;
