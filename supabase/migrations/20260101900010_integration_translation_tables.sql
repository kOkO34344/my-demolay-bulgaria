-- Integration (M3.7), translation review ledger. One row per language version of one translatable item
-- (announcement, event or resource). The text and the current state stay in the owning tables; this
-- table adds who last edited and who reviewed, and is the single place the four-eyes rule reads.
--
-- cross-domain: posts.id, events.id and resources.id. entity_id is polymorphic, so it cannot be a
-- foreign key; the deferred constraint trigger below replaces it (a source row and its ledger row may
-- be written in either order inside one transaction).
--
-- Not registered with internal.register_require_audit, on purpose: the ledger is a derived projection of
-- source rows that are themselves guarded (posts, post_translations, events and resources all demand an
-- audit row at commit). Every write happens inside a transaction in which the source table's own guard
-- already requires one, and no API role has a write grant. The only writer is internal.translation_touch,
-- called by the mirror triggers of …900050 and by nothing else.

create table public.translation_reviews (
  entity_type text not null check (entity_type in ('announcement', 'event', 'resource')),
  entity_id   uuid not null,
  locale      text not null check (locale in ('en', 'bg')),
  state       text not null check (state in ('missing', 'needs_review', 'reviewed')),
  last_editor uuid references public.members (user_id) on delete restrict,
  reviewed_by uuid references public.members (user_id) on delete restrict,
  reviewed_at timestamptz,
  updated_at  timestamptz not null,
  created_at  timestamptz not null default internal.now(),
  primary key (entity_type, entity_id, locale),
  constraint translation_reviews_reviewed_at check ((state = 'reviewed') = (reviewed_at is not null)),
  constraint translation_reviews_reviewed_by check (state = 'reviewed' or reviewed_by is null)
);
comment on table public.translation_reviews is 'PII';
create index translation_reviews_entity_idx on public.translation_reviews (entity_id);
create index translation_reviews_last_editor_idx on public.translation_reviews (last_editor);
create index translation_reviews_reviewed_by_idx on public.translation_reviews (reviewed_by);
create index translation_reviews_state_idx on public.translation_reviews (state, updated_at desc);

create function internal.translation_entity_exists() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_exists boolean;
begin
  v_exists := case new.entity_type
    when 'announcement' then exists (select 1 from public.posts p where p.id = new.entity_id)
    when 'event' then exists (select 1 from public.events e where e.id = new.entity_id)
    else exists (select 1 from public.resources r where r.id = new.entity_id) end;
  if not v_exists then
    raise exception using errcode = '23503', message = 'integration.errors.translationEntityMissing';
  end if;
  return null;
end $$;
revoke all on function internal.translation_entity_exists() from public, anon, authenticated;

create constraint trigger translation_reviews_entity_exists
  after insert or update of entity_type, entity_id on public.translation_reviews
  deferrable initially deferred for each row execute function internal.translation_entity_exists();
