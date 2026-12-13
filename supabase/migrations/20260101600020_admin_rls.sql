-- RLS of the registry tables. The admin tables have no INSERT, UPDATE or DELETE policy and no write
-- grant: every write goes through the definer RPCs of this band. integration.read is system scope
-- only, so only an active system administrator matches; a locked one holds zero grants.
-- registry_import_rows has no grant and no policy (definer RPCs only). The foundation policies on
-- role_assignments, special_assignments and position_role_mappings are not changed here.

grant select on public.registry_imports, public.registry_exceptions, public.registry_chapter_codes,
  public.registry_import_changes to authenticated;
-- identity_key (a hash of the member's identity) is never granted.
grant select (dem_id, external_ref, chapter_code, chapter_id, member_type, position_code, position_title_en,
              position_title_bg, position_level, position_chapter_id, registry_status, first_seen_import,
              last_seen_import, imported_at, created_at)
  on public.registry_people to authenticated;

create policy registry_imports_select_integration on public.registry_imports for select to authenticated
  using ((select app.holds_national('integration.read')));
create policy registry_exceptions_select_integration on public.registry_exceptions for select to authenticated
  using ((select app.holds_national('integration.read')));
create policy registry_people_select_integration on public.registry_people for select to authenticated
  using ((select app.holds_national('integration.read')));
create policy registry_chapter_codes_select_integration on public.registry_chapter_codes for select to authenticated
  using ((select app.holds_national('integration.read')));
create policy registry_import_changes_select_integration on public.registry_import_changes for select to authenticated
  using ((select app.holds_national('integration.read')));
