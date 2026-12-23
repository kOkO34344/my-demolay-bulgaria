-- Production bootstrap (band 93): the two doors by which the first production apply gets going. Production is
-- migrated without seeds, so it holds no member, no system administrator and only the three hidden placeholder
-- chapters. Creating the real chapters and running the people import both need a system administrator, and
-- there is no other path to the first one. Both functions are service role only and are called by
-- scripts/production-bootstrap (docs/PRODUCTION-RUNBOOK.md).
--
--  * public.service_bootstrap_first_admin(user, first name, last name, request id): works only while no open
--    system administrator role exists (PT409 otherwise). Creates the member (advisor, active, at large), the
--    contact row, the status event, the sysadmin role at system scope (the only scope the role allows) and two
--    audit rows: member.admin_bootstrapped (satisfies the guards of members and member_private) and
--    role.assigned (satisfies the guard of role_assignments). The guards key on one entity type each, so one
--    row cannot serve both.
--  * public.service_chapter_create(actor, chapter input, registry code, request id): create_chapter needs a user
--    session, which a script does not have. This creates the chapter through the same validation and writer
--    (audited chapter.created) and maps its registry code (audited chapter.code_mapped). Idempotent by slug.

insert into app.audit_actions (code) values
  ('member.admin_bootstrapped'),
  ('chapter.code_mapped')
on conflict do nothing;

-- The lists of the people band are repeated in full: register_require_audit replaces the list.
select internal.register_require_audit('public.members', 'member', 'user_id',
  array['member.status_changed', 'member.profile_updated', 'member.phone_changed', 'member.email_changed',
        'member.consent_changed', 'account.signup_submitted', 'account.approved', 'account.rejected',
        'invitation.accepted', 'member.promoted_senior', 'person.chapter_picked', 'member.admin_bootstrapped']);
select internal.register_require_audit('public.member_private', 'member', 'user_id',
  array['account.signup_submitted', 'account.approved', 'account.rejected', 'member.phone_changed', 'member.email_changed',
        'person.birth_date_supplied', 'member.profile_updated', 'person.birth_date_confirmed', 'member.admin_bootstrapped']);
-- A registry code is guarded by its own key (entity sync_exception, key = the code).
select internal.register_require_audit('public.registry_chapter_codes', 'sync_exception', 'code',
  array['sync.exception_resolved', 'chapter.code_mapped']);

create function public.service_bootstrap_first_admin(p_user_id uuid, p_first_name text, p_last_name text, p_request_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_first text := pg_catalog.btrim(coalesce(p_first_name, ''));
  v_last text := pg_catalog.btrim(coalesce(p_last_name, ''));
  v_email text;
  v_chapter uuid;
  v_name text;
  v_ra uuid;
begin
  -- One bootstrap at a time; the second caller waits and then finds the administrator.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('production_bootstrap'));
  if exists (select 1 from public.role_assignments ra where ra.role = 'sysadmin' and ra.ended_at is null) then
    perform internal.raise_conflict('dbCore.errors.bootstrapClosed');
  end if;
  if p_user_id is null or pg_catalog.char_length(v_first) not between 1 and 80 or pg_catalog.char_length(v_last) not between 1 and 80 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('name', 'invalid'));
  end if;
  select pg_catalog.lower(u.email) into v_email from auth.users u where u.id = p_user_id;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if exists (select 1 from public.members m where m.user_id = p_user_id) then
    perform internal.raise_conflict('dbCore.errors.bootstrapClosed');
  end if;
  select c.id into v_chapter from public.chapters c where c.slug = 'bulgaria-chapter-at-large' and c.kind = 'at_large';
  if v_chapter is null then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;

  v_name := v_first || ' ' || v_last;
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg,
                              display_name_en, display_name_bg, member_type, status, status_changed_at, chapter_id,
                              joined_at, is_fictional, language)
  values (p_user_id, internal.new_username(v_first, v_last), v_first, v_first, v_last, v_last, v_name, v_name,
          'advisor', 'active', internal.now(), v_chapter, internal.now()::date, false, 'bg');
  insert into public.member_private (user_id, email) values (p_user_id, v_email);
  insert into public.member_status_events (user_id, from_status, to_status, reason, actor_id, request_id)
  values (p_user_id, null, 'active', 'production_bootstrap', null, p_request_id);
  perform internal.audit_append('member.admin_bootstrapped', 'member', p_user_id::text, v_chapter, p_user_id,
    'messages.audit.memberAdminBootstrapped', pg_catalog.jsonb_build_object('name', internal.loc(v_name, v_name)),
    pg_catalog.jsonb_build_object('memberType', 'advisor', 'role', 'sysadmin'), null, true, p_request_id);

  insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source, assigned_by, reason)
  values (p_user_id, 'sysadmin', 'system', null, 'manual', null, 'Production bootstrap: first system administrator')
  returning id into v_ra;
  perform internal.audit_append('role.assigned', 'role_assignment', p_user_id::text, v_chapter, p_user_id,
    'messages.audit.roleAssigned',
    pg_catalog.jsonb_build_object('name', internal.loc(v_name, v_name), 'role', 'sysadmin', 'scope', 'system',
                                  'reason', 'Production bootstrap'),
    pg_catalog.jsonb_build_object('assignmentId', v_ra, 'role', 'sysadmin', 'scopeLevel', 'system',
                                  'chapterIds', 'null'::jsonb, 'source', 'manual'),
    null, true);
  return pg_catalog.jsonb_build_object('userId', p_user_id, 'role', 'sysadmin', 'memberType', 'advisor', 'chapterId', v_chapter);
end $$;

create function public.service_chapter_create(p_actor uuid, p_input jsonb, p_code text, p_request_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')));
  v_id uuid;
  v_created boolean := false;
  v_mapped boolean := false;
  v_holder uuid;
  v_names jsonb;
begin
  if not internal.people_actor_ok(p_actor, 'system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_code !~ '^[A-Z0-9_-]{2,32}$' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('code', 'invalid'));
  end if;
  perform internal.validate_chapter_input(p_input);
  select c.id into v_id from public.chapters c where c.slug = p_input ->> 'slug' for update;
  select rc.chapter_id into v_holder from public.registry_chapter_codes rc where rc.code = v_code;
  if v_holder is not null and v_holder is distinct from v_id then
    perform internal.raise_conflict('admin.errors.chapterCodeTaken');
  end if;
  v_names := pg_catalog.jsonb_build_object('chapter', internal.loc(pg_catalog.btrim(p_input -> 'name' ->> 'en'), pg_catalog.btrim(p_input -> 'name' ->> 'bg')));
  if v_id is null then
    v_id := extensions.gen_random_uuid();
    perform internal.write_chapter(v_id, p_input, true);
    perform internal.audit_append('chapter.created', 'chapter', v_id::text, v_id, null, 'messages.audit.chapterCreated',
      v_names, '{}', p_actor, false, p_request_id);
    v_created := true;
  end if;
  if v_holder is null then
    insert into public.registry_chapter_codes (code, chapter_id, created_by) values (v_code, v_id, p_actor);
    perform internal.audit_append('chapter.code_mapped', 'sync_exception', v_code, v_id, null, 'messages.audit.chapterCodeMapped',
      pg_catalog.jsonb_build_object('code', v_code), pg_catalog.jsonb_build_object('chapterId', v_id, 'chapterCode', v_code),
      p_actor);
    v_mapped := true;
  end if;
  return pg_catalog.jsonb_build_object('chapterId', v_id, 'created', v_created, 'mapped', v_mapped);
end $$;

revoke all on function public.service_bootstrap_first_admin(uuid, text, text, uuid),
  public.service_chapter_create(uuid, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.service_bootstrap_first_admin(uuid, text, text, uuid),
  public.service_chapter_create(uuid, jsonb, text, uuid) to service_role;
