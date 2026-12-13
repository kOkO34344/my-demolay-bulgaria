-- The only anon-readable object of the foundation: active chapters, public columns only.
-- A plain view (owner privileges, so it bypasses the chapters RLS) with an explicit column list;
-- its exact columns are asserted in 70_chapters.sql. Registered in tests.lint_allow(anon_object).
create view public.public_chapters as
select c.id, c.slug, c.name_en, c.name_bg, c.city_en, c.city_bg, c.description_en, c.description_bg,
       c.founded_at, c.image_path
  from public.chapters c
 where c.status = 'active';

revoke all on public.public_chapters from public, anon, authenticated, service_role;
grant select on public.public_chapters to anon, authenticated;
