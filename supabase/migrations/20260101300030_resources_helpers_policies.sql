-- Resources: visibility helper and row policies. Port of canViewResource (apps/member/src/auth/policy.ts).
--
--  * archived rows: only holders of resource.archive covering the row (national rows: any national or
--    system grant, including national_only; chapter rows: chapters_for, which excludes national_only);
--  * active rows: resource.read covering the row (national rows: held anywhere), rituals additionally
--    need ritual.read, and 'leadership' rows need post.create or event.create for the row's chapter
--    (national rows: held anywhere).
-- Locked accounts hold zero grants, so they see nothing. anon gets neither a grant nor a policy.
-- Every can* helper in a policy is an InitPlan (row-independent or set-based).

-- Same decision for an arbitrary user and instant; used by the definer RPCs and the notification audience.
-- The parity test (83_resources_rls.sql) asserts that RLS and this function agree for every persona.
create function internal.resource_visible_to(
  p_uid uuid, p_chapter uuid, p_status text, p_category text, p_visibility text, p_at timestamptz) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_target jsonb := case when p_chapter is null then '{"chapterId":null,"level":"national"}'::jsonb
                         else pg_catalog.jsonb_build_object('chapterId', p_chapter) end;
begin
  if p_uid is null then
    return false;
  end if;
  if p_status = 'archived' then
    return internal.can_for(p_uid, 'resource.archive', v_target, p_at);
  end if;
  -- "anywhere" (an empty target) for national rows, the row's chapter otherwise
  if not internal.can_for(p_uid, 'resource.read', case when p_chapter is null then '{}'::jsonb else v_target end, p_at) then
    return false;
  end if;
  if p_category = 'rituals'
     and not internal.can_for(p_uid, 'ritual.read', case when p_chapter is null then '{}'::jsonb else v_target end, p_at) then
    return false;
  end if;
  if p_visibility = 'leadership' then
    return internal.can_for(p_uid, 'post.create', case when p_chapter is null then '{}'::jsonb else v_target end, p_at)
        or internal.can_for(p_uid, 'event.create', case when p_chapter is null then '{}'::jsonb else v_target end, p_at);
  end if;
  return true;
end $$;

revoke all on function internal.resource_visible_to(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- resources: no INSERT, UPDATE or DELETE policy and no such grant (RPCs only).
-- ---------------------------------------------------------------------------------------------
create policy resources_select_member on public.resources for select to authenticated
  using (
    case when status = 'archived' then
         chapter_id = any ((select app.chapters_for('resource.archive'))::uuid[])
      or (chapter_id is null and (select app.holds_national('resource.archive')))
    else
      ( chapter_id = any ((select app.chapters_for('resource.read'))::uuid[])
        or (chapter_id is null and (select app.can_anywhere('resource.read'))) )
      and ( category <> 'rituals'
        or chapter_id = any ((select app.chapters_for('ritual.read'))::uuid[])
        or (chapter_id is null and (select app.can_anywhere('ritual.read'))) )
      and ( visibility = 'all_members'
        or chapter_id = any ((select app.chapters_for('post.create'))::uuid[])
        or chapter_id = any ((select app.chapters_for('event.create'))::uuid[])
        or (chapter_id is null and ((select app.can_anywhere('post.create')) or (select app.can_anywhere('event.create')))) )
    end );

-- The counter is as visible as its resource (the subquery runs under the caller's RLS on resources).
create policy resource_download_counts_select_member on public.resource_download_counts for select to authenticated
  using (exists (select 1 from public.resources r where r.id = resource_id));

-- Upload reservations: the uploader's own rows, while active.
create policy resource_uploads_select_own on public.resource_uploads for select to authenticated
  using (uploaded_by = (select auth.uid()) and (select app.is_active()));

-- Ritual download log: audit readers of the chapter, or national audit readers for national rows.
create policy resource_download_log_select_auditor on public.resource_download_log for select to authenticated
  using (chapter_id = any ((select app.chapters_for('audit.read.chapter'))::uuid[])
         or (chapter_id is null and (select app.holds_national('audit.read.national'))));
