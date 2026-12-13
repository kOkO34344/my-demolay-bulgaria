-- Identity RPCs (final bodies, written once): get_me, my_subject, can_i, get_member, list_members,
-- directory, chapter_list / chapter_get / create_chapter / update_chapter, update_own_profile,
-- set_member_status, my_linked_children. Every RPC follows the pattern documented in
-- …000020_errors_clock_helpers.sql. Shapes are exact-key camelCase jsonb (TS types in
-- apps/member/src/domain/types); key sets are exported from supabase/tools/gen-db.ts to
-- supabase/generated/shapes.json and asserted in pgTAP.

-- ---------------------------------------------------------------------------------------------
-- JSON builders (internal; invoked only from definer RPCs)
-- ---------------------------------------------------------------------------------------------
create function internal.scope_json(p_level text, p_ids uuid[]) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('level', p_level)
      || case when p_ids is null then '{}'::jsonb else pg_catalog.jsonb_build_object('chapterIds', pg_catalog.to_jsonb(p_ids)) end
$$;

create function internal.role_assignment_json(p_ra public.role_assignments) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p_ra.id, 'userId', p_ra.user_id, 'role', p_ra.role,
    'scope', internal.scope_json(p_ra.scope_level, p_ra.chapter_ids),
    'source', p_ra.source, 'mappingId', p_ra.mapping_id, 'assignedBy', p_ra.assigned_by,
    'assignedAt', internal.iso(p_ra.started_at), 'reason', p_ra.reason,
    'endedAt', case when p_ra.ended_at is null then null else internal.iso(p_ra.ended_at) end)
$$;

create function internal.special_assignment_json(p_sa public.special_assignments) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p_sa.id, 'userId', p_sa.user_id, 'permission', p_sa.permission,
    'scope', internal.scope_json(p_sa.scope_level, p_sa.chapter_ids),
    'startsAt', internal.iso(p_sa.starts_at), 'endsAt', internal.iso(p_sa.ends_at), 'reason', coalesce(p_sa.reason, ''),
    'approverId', p_sa.assigned_by, 'createdBy', p_sa.assigned_by, 'createdAt', internal.iso(p_sa.created_at),
    'revokedAt', case when p_sa.revoked_at is null then null else internal.iso(p_sa.revoked_at) end,
    'revokedBy', p_sa.revoked_by, 'revokeReason', p_sa.revoked_reason)
$$;

-- Notification preferences of a member as {categories, digest} (defaults when no row exists).
create function internal.prefs_json(p_uid uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'categories', coalesce(p.categories, (internal.default_notification_prefs()) -> 'categories'),
    'digest', coalesce(p.digest, 'off'))
    from (select 1) x left join public.notification_prefs p on p.user_id = p_uid
$$;

-- May p_viewer read this member row? Mirrors the members RLS branches (own row, staff of the
-- chapter, roster of active directory-listed members).
create function internal.can_see_member(p_viewer uuid, p_target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
     where m.user_id = p_target
       and p_viewer is not null
       and ((m.user_id = p_viewer and exists (select 1 from public.members v where v.user_id = p_viewer and v.status = 'active'))
         or internal.can_for(p_viewer, 'member.access.manage', pg_catalog.jsonb_build_object('chapterId', m.chapter_id), internal.now())
         or internal.can_for(p_viewer, 'role.read', pg_catalog.jsonb_build_object('chapterId', m.chapter_id), internal.now())
         or (m.status = 'active' and m.show_in_directory
             and internal.can_for(p_viewer, 'chapter.directory.read', pg_catalog.jsonb_build_object('chapterId', m.chapter_id), internal.now()))))
$$;

-- MemberProfile + account (+ the private block and role data when allowed). p_self / p_private /
-- p_staff are decided by the caller of this builder.
create function internal.member_json(p_uid uuid, p_full boolean, p_private boolean, p_staff boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  m public.members%rowtype;
  mp public.member_private%rowtype;
  v_json jsonb;
begin
  select * into m from public.members where user_id = p_uid;
  if not found then
    return null;
  end if;
  v_json := pg_catalog.jsonb_build_object(
    'userId', m.user_id,
    'firstName', internal.loc(m.first_name_en, m.first_name_bg),
    'lastName', internal.loc(m.last_name_en, m.last_name_bg),
    'displayName', internal.loc(m.display_name_en, m.display_name_bg),
    'avatarUrl', m.avatar_path,
    'memberType', m.member_type,
    'demId', case when p_full then m.dem_id else null end,
    'linkedMemberIds', case when p_full then pg_catalog.to_jsonb(coalesce((
        select array_agg(l.child_id order by l.child_id) from public.parent_child_links l where l.parent_id = m.user_id and l.ended_at is null), '{}'::uuid[]))
      else '[]'::jsonb end,
    'chapterId', m.chapter_id,
    'importedPosition', null,
    'joinedAt', m.joined_at,
    'bio', m.bio,
    'notificationPreferences', internal.prefs_json(m.user_id),
    'privacy', pg_catalog.jsonb_build_object('showInDirectory', m.show_in_directory, 'allowMessages', m.allow_messages),
    'account', pg_catalog.jsonb_build_object(
      'id', m.user_id, 'username', m.username, 'status', m.status,
      'lastLoginAt', case when p_staff then (case when m.last_login_at is null then null else internal.iso(m.last_login_at) end) else null end,
      'createdAt', internal.iso(m.created_at), 'mfaEnabled', false));
  if p_private then
    select * into mp from public.member_private where user_id = p_uid;
    v_json := v_json || pg_catalog.jsonb_build_object('private', pg_catalog.jsonb_build_object(
      'email', mp.email, 'phone', mp.phone, 'birthDate', mp.birth_date, 'address', mp.address,
      'consents', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', c.kind, 'version', c.version, 'acceptedAt', internal.iso(c.accepted_at)) order by c.kind)
          from (select distinct on (kind) * from public.member_consents where user_id = p_uid order by kind, accepted_at desc, created_at desc) c
         where c.granted), '[]'::jsonb)));
  else
    v_json := v_json || '{"private": null}'::jsonb;
  end if;
  return v_json;
end $$;

-- MemberDetail = member_json + open role assignments and live special assignments.
create function internal.member_detail_json(p_uid uuid, p_viewer uuid, p_audit_private boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.members%rowtype;
  v_self boolean;
  v_private boolean;
  v_staff boolean;
  v_target jsonb;
begin
  select * into m from public.members where user_id = p_uid;
  v_target := pg_catalog.jsonb_build_object('chapterId', m.chapter_id);
  v_self := p_viewer = p_uid;
  v_private := v_self or internal.can_for(p_viewer, 'member.profile.read', v_target, internal.now());
  v_staff := v_self or internal.can_for(p_viewer, 'member.access.manage', v_target, internal.now());
  if p_audit_private and v_private and not v_self then
    perform internal.audit_append('member.private_viewed', 'member', p_uid::text, m.chapter_id, p_uid,
      'dbCore.audit.privateViewed', '{}',
      pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('email', 'phone', 'birthDate', 'address')),
      p_viewer);
  end if;
  return internal.member_json(p_uid, v_private, v_private, v_staff)
    || pg_catalog.jsonb_build_object(
      'roleAssignments', coalesce((select pg_catalog.jsonb_agg(internal.role_assignment_json(ra) order by ra.started_at, ra.id)
                                    from public.role_assignments ra where ra.user_id = p_uid and ra.ended_at is null), '[]'::jsonb),
      'specialAssignments', coalesce((select pg_catalog.jsonb_agg(internal.special_assignment_json(sa) order by sa.starts_at, sa.id)
                                       from public.special_assignments sa
                                      where sa.user_id = p_uid and sa.revoked_at is null and sa.ends_at > internal.now()), '[]'::jsonb));
end $$;

-- Chapter JSON. meeting is null when the viewer cannot read chapter_details.
create function internal.chapter_json(p_id uuid, p_viewer uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.chapters%rowtype;
  d public.chapter_details%rowtype;
  v_meeting boolean;
begin
  select * into c from public.chapters where id = p_id;
  if not found then
    return null;
  end if;
  v_meeting := internal.can_for(p_viewer, 'chapter.read', pg_catalog.jsonb_build_object('chapterId', p_id), internal.now());
  select * into d from public.chapter_details where chapter_id = p_id;
  return pg_catalog.jsonb_build_object(
    'id', c.id, 'slug', c.slug,
    'name', internal.loc(c.name_en, c.name_bg), 'city', internal.loc(c.city_en, c.city_bg),
    'description', internal.loc(c.description_en, c.description_bg),
    'foundedAt', c.founded_at,
    'meeting', case when v_meeting and d.chapter_id is not null then pg_catalog.jsonb_build_object(
        'schedule', internal.loc(d.meeting_schedule_en, d.meeting_schedule_bg),
        'venue', internal.loc(d.meeting_venue_en, d.meeting_venue_bg),
        'address', internal.loc(d.meeting_address_en, d.meeting_address_bg),
        'notes', case when d.meeting_notes_en is null and d.meeting_notes_bg is null then null
                      else internal.loc(coalesce(d.meeting_notes_en, ''), coalesce(d.meeting_notes_bg, '')) end)
      else null end,
    'status', c.status, 'isFictional', c.is_fictional, 'imageUrl', c.image_path,
    'createdAt', internal.iso(c.created_at), 'updatedAt', internal.iso(c.updated_at));
end $$;

-- DirectoryEntry for one member (viewer = auth.uid()).
create function internal.directory_entry_json(p_uid uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', m.user_id,
    'displayName', internal.loc(m.display_name_en, m.display_name_bg),
    'avatarUrl', (internal.person_ref(m.user_id)) ->> 'avatarUrl',
    'chapterId', m.chapter_id,
    'position', null,
    'positionIsDemoData', false,
    'isLeader', exists (select 1 from public.role_assignments ra where ra.user_id = m.user_id and ra.ended_at is null)
                or m.member_type = 'advisor',
    'canContact', m.allow_messages and m.user_id <> (select auth.uid()))
    from public.members m where m.user_id = p_uid
$$;

-- ---------------------------------------------------------------------------------------------
-- Session and capability reads
-- ---------------------------------------------------------------------------------------------
-- The caller's policy Subject. A locked caller still receives their own status (and no roles).
create function public.my_subject() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  m public.members%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  select * into m from public.members where user_id = v_uid;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return pg_catalog.jsonb_build_object(
    'userId', m.user_id, 'memberType', m.member_type, 'accountStatus', m.status, 'homeChapterId', m.chapter_id,
    'linkedMemberIds', pg_catalog.to_jsonb(case when m.status = 'active' then internal.linked_children(v_uid) else '{}'::uuid[] end),
    'roles', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role', ra.role, 'scope', internal.scope_json(ra.scope_level, ra.chapter_ids)) order by ra.started_at, ra.id)
                         from public.role_assignments ra where ra.user_id = v_uid and ra.ended_at is null), '[]'::jsonb),
    'specialAssignments', coalesce((select pg_catalog.jsonb_agg(internal.special_assignment_json(sa) order by sa.starts_at, sa.id)
                                      from public.special_assignments sa
                                     where sa.user_id = v_uid and sa.revoked_at is null and sa.ends_at > internal.now()), '[]'::jsonb));
end $$;

-- Capability check for the UI. Validates the target shape (PT422 on a malformed one).
create function public.can_i(p text, p_target jsonb default '{}') returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_key text;
begin
  if (select auth.uid()) is null then
    perform internal.raise_unauthorized();
  end if;
  if p_target is null or pg_catalog.jsonb_typeof(p_target) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('target', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p_target) k loop
    if v_key not in ('chapterId', 'chapterIds', 'ownerId', 'level') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('target', v_key));
    end if;
  end loop;
  if p_target ? 'chapterId' and pg_catalog.jsonb_typeof(p_target -> 'chapterId') not in ('null', 'string') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('target', 'chapterId'));
  end if;
  if p_target ? 'chapterId' and pg_catalog.jsonb_typeof(p_target -> 'chapterId') = 'string'
     and internal.try_uuid(p_target ->> 'chapterId') is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('target', 'chapterId'));
  end if;
  if p_target ? 'chapterIds' and (pg_catalog.jsonb_typeof(p_target -> 'chapterIds') <> 'array'
     or exists (select 1 from pg_catalog.jsonb_array_elements(p_target -> 'chapterIds') e
                 where pg_catalog.jsonb_typeof(e) <> 'string' or internal.try_uuid(e #>> '{}') is null)) then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('target', 'chapterIds'));
  end if;
  if p_target ? 'ownerId' and (pg_catalog.jsonb_typeof(p_target -> 'ownerId') <> 'string'
     or internal.try_uuid(p_target ->> 'ownerId') is null) then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('target', 'ownerId'));
  end if;
  if p_target ? 'level' and (p_target ->> 'level') not in ('national', 'chapter') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('target', 'level'));
  end if;
  return app.can(p, p_target);
end $$;

create function public.my_linked_children() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  return coalesce((select pg_catalog.jsonb_agg(internal.person_ref(c.id) order by c.id)
                     from unnest(internal.linked_children(v_uid)) c(id)
                     join public.members m on m.user_id = c.id and m.status = 'active'), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Members
-- ---------------------------------------------------------------------------------------------
-- The caller's own profile including their own restricted fields (never audited).
create function public.get_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members where user_id = v_uid) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return internal.member_json(v_uid, true, true, true);
end $$;

-- Staff view of a member. The private block appears only for the member themself or holders of
-- member.profile.read in the member's chapter; a staff read writes member.private_viewed (field
-- names only). Callers that cannot read the member at all get PT404 (existence masking).
create function public.get_member(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not internal.can_see_member(v_uid, p_user_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return internal.member_detail_json(p_user_id, v_uid, true);
end $$;

-- Staff roster, filtered to the members the caller may see. No contact data.
create function public.list_members(
  p_search text default null, p_chapter_id uuid default null, p_role text default null,
  p_member_type text default null, p_status text default null, p_page int default 1, p_page_size int default 25) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_page int := greatest(coalesce(p_page, 1), 1);
  v_size int := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_total int;
  v_items jsonb;
  v_manage uuid[] := app.chapters_for('member.access.manage');
  v_role_read uuid[] := app.chapters_for('role.read');
  v_roster uuid[] := app.chapters_for('chapter.directory.read');
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  with base as (
    select m.*
      from public.members m
     where (m.user_id = v_uid
            or m.chapter_id = any (v_manage) or m.chapter_id = any (v_role_read)
            or (m.chapter_id = any (v_roster) and m.status = 'active' and m.show_in_directory))
       and (p_chapter_id is null or m.chapter_id = p_chapter_id)
       and (p_member_type is null or p_member_type = 'all' or m.member_type = p_member_type)
       and (p_status is null or p_status = 'all' or m.status = p_status)
       and (p_role is null or p_role = 'all' or exists (select 1 from public.role_assignments ra where ra.user_id = m.user_id and ra.ended_at is null and ra.role = p_role))
       and (v_search is null or m.display_name_en ilike '%' || v_search || '%' or m.display_name_bg ilike '%' || v_search || '%'
            or m.username::text ilike '%' || v_search || '%')
  ), page as (
    select b.* from base b order by b.display_name_en, b.user_id limit v_size offset (v_page - 1) * v_size
  )
  select (select count(*) from base),
         coalesce(pg_catalog.jsonb_agg(
           pg_catalog.jsonb_build_object(
             'userId', m.user_id, 'username', m.username, 'displayName', internal.loc(m.display_name_en, m.display_name_bg),
             'avatarUrl', (internal.person_ref(m.user_id)) ->> 'avatarUrl', 'chapterId', m.chapter_id,
             'status', m.status, 'memberType', m.member_type,
             'roles', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role', ra.role, 'scope', internal.scope_json(ra.scope_level, ra.chapter_ids)) order by r.rank desc, ra.role)
                                  from public.role_assignments ra join app.roles r on r.code = ra.role
                                 where ra.user_id = m.user_id and ra.ended_at is null), '[]'::jsonb),
             'importedPosition', null, 'joinedAt', m.joined_at,
             'lastLoginAt', case when m.chapter_id = any (v_manage) and m.last_login_at is not null then internal.iso(m.last_login_at) else null end)
           order by m.display_name_en, m.user_id), '[]'::jsonb)
    into v_total, v_items
    from page m;
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;

-- Privacy-safe chapter directory (chapter.read in scope; never parents). Hidden members are absent.
create function public.directory(p_chapter_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_in_chapter('chapter.read', p_chapter_id) or not exists (select 1 from public.chapters where id = p_chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return coalesce((select pg_catalog.jsonb_agg(internal.directory_entry_json(m.user_id) order by m.display_name_en, m.user_id)
                     from public.members m
                    where m.chapter_id = p_chapter_id and m.status = 'active' and m.show_in_directory), '[]'::jsonb);
end $$;

-- Own profile edit: bio, avatar and privacy settings ONLY. Email and phone are never accepted
-- (bug 6): they change through GoTrue's confirmed flows and sync_member_contact.
create function public.update_own_profile(p_changes jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text;
  v_replay boolean;
  v_fields text[] := '{}';
  m public.members%rowtype;
  v_privacy jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'member.profile_updated');
  if p_changes is null or pg_catalog.jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('changes', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p_changes) k loop
    if v_key not in ('bio', 'avatarUrl', 'privacy') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;
  if p_changes ? 'bio' and pg_catalog.jsonb_typeof(p_changes -> 'bio') not in ('null', 'string') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('bio', 'string'));
  end if;
  if p_changes ? 'bio' and char_length(coalesce(p_changes ->> 'bio', '')) > app.limit('LIMIT_NOTE') then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('bio', pg_catalog.jsonb_build_object('count', app.limit('LIMIT_NOTE'))));
  end if;
  if p_changes ? 'avatarUrl' and pg_catalog.jsonb_typeof(p_changes -> 'avatarUrl') = 'string'
     and (p_changes ->> 'avatarUrl') not like v_uid::text || '/avatar/%' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('avatarUrl', 'ownFolder'));
  end if;
  if p_changes ? 'avatarUrl' and pg_catalog.jsonb_typeof(p_changes -> 'avatarUrl') not in ('null', 'string') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('avatarUrl', 'string'));
  end if;
  v_privacy := p_changes -> 'privacy';
  if p_changes ? 'privacy' then
    if pg_catalog.jsonb_typeof(v_privacy) <> 'object'
       or exists (select 1 from pg_catalog.jsonb_each(v_privacy) e
                   where e.key not in ('showInDirectory', 'allowMessages') or pg_catalog.jsonb_typeof(e.value) <> 'boolean') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('privacy', 'object'));
    end if;
  end if;
  if not v_replay then
    select * into m from public.members where user_id = v_uid for update;
    if p_changes ? 'bio' then
      update public.members set bio = nullif(btrim(p_changes ->> 'bio'), '') where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'bio'::text);
    end if;
    if p_changes ? 'avatarUrl' then
      update public.members set avatar_path = p_changes ->> 'avatarUrl' where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'avatarUrl'::text);
    end if;
    if v_privacy ? 'showInDirectory' then
      update public.members set show_in_directory = (v_privacy ->> 'showInDirectory')::boolean where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'privacy.showInDirectory'::text);
    end if;
    if v_privacy ? 'allowMessages' then
      update public.members set allow_messages = (v_privacy ->> 'allowMessages')::boolean where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'privacy.allowMessages'::text);
    end if;
    perform internal.audit_append('member.profile_updated', 'member', v_uid::text, m.chapter_id, v_uid,
      'messages.audit.profileUpdated', '{}', pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields)),
      null, false, p_request_id);
  end if;
  return internal.member_json(v_uid, true, true, true);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Status changes
-- ---------------------------------------------------------------------------------------------
-- Transitions: active<->suspended and active|suspended -> expelled need member.access.manage;
-- expelled -> anything needs system.manage; ANY transition out of pending raises PT403
-- invalid_transition (activation exists only as accounts' activate_pending, rejection only
-- through accounts). Locking ends open roles, revokes special assignments, bans the auth user,
-- revokes sessions and runs the member-lock hooks, all in one transaction, with the audit rows
-- the guarded tables require.
create function public.set_member_status(p_user_id uuid, p_to text, p_reason text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  m public.members%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_lock boolean;
  v_caller_rank int;
  v_target_rank int;
  v_system boolean;
  v_name jsonb;
  v_now timestamptz := internal.now();
  r record;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'member.status_changed');
  if p_to is null or p_to not in ('pending', 'active', 'suspended', 'expelled') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('status', 'invalid'));
  end if;
  if char_length(v_reason) < app.limit('MIN_REASON_LENGTH') then
    perform internal.raise_validation('validation.tooShort', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', app.limit('MIN_REASON_LENGTH'))));
  end if;
  select * into m from public.members where user_id = p_user_id for update;
  if not found or not internal.can_see_member(v_uid, p_user_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if p_user_id = v_uid then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'self_action');
  end if;
  if not internal.can_manage_member(v_uid, p_user_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;

  -- state machine
  -- (a replay skips the state checks: the change is already applied, so the retry only re-authorizes)
  v_system := internal.can_for(v_uid, 'system.manage', '{}', v_now);
  if not v_replay then
    if m.status = 'pending' or p_to = 'pending' or p_to = m.status then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
    end if;
    if m.status = 'expelled' and not v_system then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
    end if;
  end if;

  -- rank guard: the target's highest open role must rank strictly below the caller's, unless the
  -- caller holds system.manage (no national exception).
  select coalesce(max(r2.rank), 0) into v_caller_rank from public.role_assignments ra join app.roles r2 on r2.code = ra.role
   where ra.user_id = v_uid and ra.ended_at is null;
  select coalesce(max(r2.rank), 0) into v_target_rank from public.role_assignments ra join app.roles r2 on r2.code = ra.role
   where ra.user_id = p_user_id and ra.ended_at is null;
  if not v_system and v_target_rank >= v_caller_rank then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'role_escalation');
  end if;

  v_lock := p_to in ('suspended', 'expelled');
  if v_lock and internal.would_orphan_system_admin(p_user_id) then
    perform internal.raise_conflict('dbCore.errors.lastAdmin');
  end if;

  if not v_replay then
    v_name := internal.loc(m.display_name_en, m.display_name_bg);
    if v_lock then
      -- notify while the member is still active (non-active recipients are skipped)
      perform internal.notify_users(array[p_user_id], 'account',
        case p_to when 'expelled' then 'dbCore.notifications.accountExpelled' else 'dbCore.notifications.accountSuspended' end,
        '{}', null, v_uid);
    end if;
    update public.members
       set status = p_to, status_reason = v_reason, status_changed_at = v_now, status_changed_by = v_uid
     where user_id = p_user_id;
    insert into public.member_status_events (user_id, from_status, to_status, reason, actor_id, request_id, at)
    values (p_user_id, m.status, p_to, v_reason, v_uid, p_request_id, v_now);
    perform internal.audit_append('member.status_changed', 'member', p_user_id::text, m.chapter_id, p_user_id,
      'messages.audit.memberStatusChanged',
      pg_catalog.jsonb_build_object('name', v_name, 'status', p_to, 'reason', v_reason),
      pg_catalog.jsonb_build_object('from', m.status, 'to', p_to), null, false, p_request_id);

    if v_lock then
      for r in select ra.id, ra.role, ra.scope_level from public.role_assignments ra where ra.user_id = p_user_id and ra.ended_at is null order by ra.id loop
        update public.role_assignments set ended_at = v_now, ended_by = v_uid, ended_reason = 'account_locked' where id = r.id;
        perform internal.audit_append('role.removed', 'role_assignment', p_user_id::text, m.chapter_id, p_user_id,
          'messages.audit.roleRemoved',
          pg_catalog.jsonb_build_object('name', v_name, 'role', r.role, 'scope', r.scope_level, 'reason', v_reason),
          pg_catalog.jsonb_build_object('assignmentId', r.id));
      end loop;
      for r in select sa.id, sa.permission from public.special_assignments sa
                where sa.user_id = p_user_id and sa.revoked_at is null and sa.ends_at > v_now order by sa.id loop
        update public.special_assignments set revoked_at = v_now, revoked_by = v_uid, revoked_reason = 'account_locked' where id = r.id;
        perform internal.audit_append('special_assignment.revoked', 'special_assignment', p_user_id::text, m.chapter_id, p_user_id,
          'messages.audit.specialAssignmentRevoked',
          pg_catalog.jsonb_build_object('name', v_name, 'permission', r.permission, 'reason', v_reason),
          pg_catalog.jsonb_build_object('assignmentId', r.id));
      end loop;
      perform internal.set_banned_until(p_user_id, v_now + interval '100 years');
      perform internal.revoke_sessions(p_user_id);
      perform internal.run_member_lock_hooks(p_user_id);
    else
      perform internal.set_banned_until(p_user_id, null);
      perform internal.notify_users(array[p_user_id], 'account', 'dbCore.notifications.accountReinstated',
        '{}', null, v_uid);
    end if;
  end if;
  return internal.member_detail_json(p_user_id, v_uid, false);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Chapters
-- ---------------------------------------------------------------------------------------------
create function public.chapter_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  return coalesce((select pg_catalog.jsonb_agg(internal.chapter_json(c.id, v_uid) order by c.name_en, c.id) from public.chapters c), '[]'::jsonb);
end $$;

-- Chapter plus its leaders (officers and advisors, privacy-safe entries) and member count.
create function public.chapter_get(p_chapter_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not exists (select 1 from public.chapters where id = p_chapter_id) or not app.can_in_chapter('chapter.read', p_chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return internal.chapter_json(p_chapter_id, v_uid) || pg_catalog.jsonb_build_object(
    'leaders', coalesce((select pg_catalog.jsonb_agg(internal.directory_entry_json(m.user_id) order by m.display_name_en, m.user_id)
                           from public.members m
                          where m.chapter_id = p_chapter_id and m.status = 'active' and m.show_in_directory
                            and (m.member_type = 'advisor' or exists (select 1 from public.role_assignments ra where ra.user_id = m.user_id and ra.ended_at is null))), '[]'::jsonb),
    'memberCount', (select count(*) from public.members m where m.chapter_id = p_chapter_id and m.status = 'active'));
end $$;

-- Validates a ChapterInput-shaped jsonb; raises PT422 naming the first bad field.
create function internal.validate_chapter_input(p_input jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  v_field text;
begin
  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'object'));
  end if;
  if coalesce(p_input ->> 'slug', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_input ->> 'slug') > 60 then
    perform internal.raise_validation('validation.invalidFormat', pg_catalog.jsonb_build_object('slug', 'invalid'));
  end if;
  foreach v_field in array array['name', 'city'] loop
    if char_length(btrim(coalesce(p_input -> v_field ->> 'en', ''))) = 0 or char_length(btrim(coalesce(p_input -> v_field ->> 'bg', ''))) = 0 then
      perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object(v_field, 'required'));
    end if;
  end loop;
  if coalesce(p_input ->> 'status', '') not in ('active', 'inactive') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('status', 'invalid'));
  end if;
  if p_input ? 'foundedAt' and p_input -> 'foundedAt' <> 'null'::jsonb and internal.try_date(p_input ->> 'foundedAt') is null then
    perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('foundedAt', 'invalid'));
  end if;
  if pg_catalog.jsonb_typeof(p_input -> 'meeting') is distinct from 'object' then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('meeting', 'required'));
  end if;
  foreach v_field in array array['schedule', 'venue'] loop
    if char_length(btrim(coalesce(p_input -> 'meeting' -> v_field ->> 'en', ''))) = 0 or char_length(btrim(coalesce(p_input -> 'meeting' -> v_field ->> 'bg', ''))) = 0 then
      perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('meeting.' || v_field, 'required'));
    end if;
  end loop;
end $$;

create function internal.write_chapter(p_id uuid, p_input jsonb, p_create boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_mt jsonb := p_input -> 'meeting';
  v_notes jsonb := case when pg_catalog.jsonb_typeof(v_mt -> 'notes') = 'object' then v_mt -> 'notes' else null end;
begin
  if p_create then
    insert into public.chapters (id, slug, name_en, name_bg, city_en, city_bg, description_en, description_bg, founded_at, status, image_path)
    values (p_id, p_input ->> 'slug', btrim(p_input -> 'name' ->> 'en'), btrim(p_input -> 'name' ->> 'bg'),
            btrim(p_input -> 'city' ->> 'en'), btrim(p_input -> 'city' ->> 'bg'),
            coalesce(p_input -> 'description' ->> 'en', ''), coalesce(p_input -> 'description' ->> 'bg', ''),
            internal.try_date(p_input ->> 'foundedAt'), p_input ->> 'status', nullif(p_input ->> 'imageUrl', ''));
    insert into public.chapter_details (chapter_id) values (p_id);
  else
    update public.chapters set slug = p_input ->> 'slug', name_en = btrim(p_input -> 'name' ->> 'en'), name_bg = btrim(p_input -> 'name' ->> 'bg'),
           city_en = btrim(p_input -> 'city' ->> 'en'), city_bg = btrim(p_input -> 'city' ->> 'bg'),
           description_en = coalesce(p_input -> 'description' ->> 'en', ''), description_bg = coalesce(p_input -> 'description' ->> 'bg', ''),
           founded_at = internal.try_date(p_input ->> 'foundedAt'), status = p_input ->> 'status', image_path = nullif(p_input ->> 'imageUrl', '')
     where id = p_id;
  end if;
  update public.chapter_details set
    meeting_schedule_en = btrim(v_mt -> 'schedule' ->> 'en'), meeting_schedule_bg = btrim(v_mt -> 'schedule' ->> 'bg'),
    meeting_venue_en = btrim(v_mt -> 'venue' ->> 'en'), meeting_venue_bg = btrim(v_mt -> 'venue' ->> 'bg'),
    meeting_address_en = coalesce(v_mt -> 'address' ->> 'en', ''), meeting_address_bg = coalesce(v_mt -> 'address' ->> 'bg', ''),
    meeting_notes_en = v_notes ->> 'en', meeting_notes_bg = v_notes ->> 'bg'
   where chapter_id = p_id;
end $$;

create function public.create_chapter(p_input jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid;
  v_replay boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'chapter.created');
  if not app.can_national('chapter.update') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  perform internal.validate_chapter_input(p_input);
  if v_replay then
    select a.entity_id::uuid into v_id from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id;
    return internal.chapter_json(v_id, v_uid);
  end if;
  v_id := extensions.gen_random_uuid();
  begin
    perform internal.write_chapter(v_id, p_input, true);
  exception when unique_violation then
    perform internal.raise_conflict('dbCore.errors.slugTaken');
  end;
  perform internal.audit_append('chapter.created', 'chapter', v_id::text, v_id, null, 'messages.audit.chapterCreated',
    pg_catalog.jsonb_build_object('chapter', internal.loc(btrim(p_input -> 'name' ->> 'en'), btrim(p_input -> 'name' ->> 'bg'))),
    '{}', null, false, p_request_id);
  return internal.chapter_json(v_id, v_uid);
end $$;

create function public.update_chapter(p_chapter_id uuid, p_input jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'chapter.updated');
  if not exists (select 1 from public.chapters where id = p_chapter_id for update) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not app.can_in_chapter('chapter.update', p_chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  perform internal.validate_chapter_input(p_input);
  if not v_replay then
    begin
      perform internal.write_chapter(p_chapter_id, p_input, false);
    exception when unique_violation then
      perform internal.raise_conflict('dbCore.errors.slugTaken');
    end;
    perform internal.audit_append('chapter.updated', 'chapter', p_chapter_id::text, p_chapter_id, null, 'messages.audit.chapterUpdated',
      pg_catalog.jsonb_build_object('chapter', internal.loc(btrim(p_input -> 'name' ->> 'en'), btrim(p_input -> 'name' ->> 'bg'))),
      '{}', null, false, p_request_id);
  end if;
  return internal.chapter_json(p_chapter_id, v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------
revoke all on function internal.scope_json(text, uuid[]), internal.role_assignment_json(public.role_assignments),
  internal.special_assignment_json(public.special_assignments), internal.prefs_json(uuid),
  internal.can_see_member(uuid, uuid), internal.member_json(uuid, boolean, boolean, boolean),
  internal.member_detail_json(uuid, uuid, boolean), internal.chapter_json(uuid, uuid),
  internal.directory_entry_json(uuid), internal.validate_chapter_input(jsonb),
  internal.write_chapter(uuid, jsonb, boolean) from public, anon, authenticated;

revoke all on function public.my_subject(), public.can_i(text, jsonb), public.my_linked_children(), public.get_me(),
  public.get_member(uuid), public.list_members(text, uuid, text, text, text, int, int), public.directory(uuid),
  public.update_own_profile(jsonb, uuid), public.set_member_status(uuid, text, text, uuid),
  public.chapter_list(), public.chapter_get(uuid), public.create_chapter(jsonb, uuid),
  public.update_chapter(uuid, jsonb, uuid) from public, anon;
grant execute on function public.my_subject(), public.can_i(text, jsonb), public.my_linked_children(), public.get_me(),
  public.get_member(uuid), public.list_members(text, uuid, text, text, text, int, int), public.directory(uuid),
  public.update_own_profile(jsonb, uuid), public.set_member_status(uuid, text, text, uuid),
  public.chapter_list(), public.chapter_get(uuid), public.create_chapter(jsonb, uuid),
  public.update_chapter(uuid, jsonb, uuid) to authenticated;
