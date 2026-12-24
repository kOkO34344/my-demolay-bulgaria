-- Owner decision 2026-12-24: only an officer (an office holder for the post's audience: translation.create, the
-- office probe of 20260101980200) may ask for a post's public mirror. Members, advisors without an office, seniors
-- and parents write posts (M2i.6) but cannot request it: on insert their request is dropped, and on update the
-- request stays as it was, so a member editing an officer-flagged draft neither sets nor clears it.
-- Calls without a signed-in user (service imports) are left alone.
create function internal.posts_public_mirror_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if app.can_post('translation.create', new.audience_scope, new.chapter_ids) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.public_requested := false;
  elsif new.public_requested is distinct from old.public_requested then
    new.public_requested := old.public_requested;
    new.public_approved_by := old.public_approved_by;
    new.public_approved_at := old.public_approved_at;
  end if;
  return new;
end $$;

revoke all on function internal.posts_public_mirror_guard() from public, anon, authenticated;

create trigger posts_public_mirror_guard
  before insert or update of public_requested on public.posts
  for each row execute function internal.posts_public_mirror_guard();
