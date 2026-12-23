-- People registry (M2d.1, band 93): the hidden national placeholder chapters (kind at_large and national_staff) are
-- reference rows for person records. They never appear in a listing a person picks a chapter from, in a public
-- chapter view or in a chapter count. Each function below is copied from its latest definition and changed only by
-- the filter kind = 'chapter'.

-- app.chapters_for (20260101000070): a national grant lists the real chapters only. This also keeps
-- public.chapter_summaries (20260101900070), which reads app.chapters_for, to real chapters.
create or replace function app.chapters_for(p text) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.assert_permission(p);
  return (
    select coalesce(array_agg(distinct c), '{}'::uuid[])
      from internal.effective_grants_for((select auth.uid()), internal.now()) g
     cross join lateral unnest(
       case when g.scope_level in ('chapter', 'multi_chapter') then g.chapter_ids
            when g.scope_level in ('national', 'system') and not g.national_only then (select array_agg(id) from public.chapters where kind = 'chapter')
            else '{}'::uuid[] end) c
     where g.permission = p);
end $$;

-- public.chapter_list (20260101000120)
create or replace function public.chapter_list() returns jsonb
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
  return coalesce((select pg_catalog.jsonb_agg(internal.chapter_json(c.id, v_uid) order by c.name_en, c.id) from public.chapters c where c.kind = 'chapter'), '[]'::jsonb);
end $$;

-- public.public_chapters (20260101000130): same columns, same grants.
create or replace view public.public_chapters as
select c.id, c.slug, c.name_en, c.name_bg, c.city_en, c.city_bg, c.description_en, c.description_bg,
       c.founded_at, c.image_path
  from public.chapters c
 where c.status = 'active' and c.kind = 'chapter';

-- public.signup_options (20260101500040)
create or replace function public.signup_options() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'chapters', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', internal.loc(c.name_en, c.name_bg)) order by c.name_en, c.id)
                            from public.chapters c where c.status = 'active' and not c.is_fictional and c.kind = 'chapter'), '[]'::jsonb),
    'consentVersions', pg_catalog.jsonb_build_object(
      'privacy', (select d.version from public.consent_documents d where d.kind = 'privacy' and d.is_current),
      'terms', (select d.version from public.consent_documents d where d.kind = 'terms' and d.is_current),
      'photo', (select d.version from public.consent_documents d where d.kind = 'photo' and d.is_current)))
$$;
