-- Integration (M3.7), translation_reviews: forced RLS, one SELECT policy, column grants and the
-- security_invoker view. No INSERT, UPDATE or DELETE policy and no write grant: the only writer is
-- internal.translation_touch, called by the mirror triggers.
alter table public.translation_reviews enable row level security;
alter table public.translation_reviews force row level security;
revoke all on public.translation_reviews from public, anon, authenticated, service_role;
-- last_editor and created_at are never granted.
grant select (entity_type, entity_id, locale, state, updated_at, reviewed_by, reviewed_at) on public.translation_reviews to authenticated;

-- Holders of an all-chapter translation grant see every row (InitPlans); others see the rows of items
-- they may translate. The per-row helper is registered in tests.lint_allow (seeds/90_integration.sql).
create policy translation_reviews_select_staff on public.translation_reviews for select to authenticated
  using ((select app.is_active())
         and ((select app.holds_all_chapters('translation.create'))
              or (select app.holds_all_chapters('translation.review'))
              or app.can_translate_entity(entity_type, entity_id)));

create view public.translation_reviews_v with (security_invoker = true) as
  select entity_type, entity_id, locale, state, updated_at, reviewed_by, reviewed_at
    from public.translation_reviews;
revoke all on public.translation_reviews_v from public, anon, authenticated, service_role;
grant select on public.translation_reviews_v to authenticated;
