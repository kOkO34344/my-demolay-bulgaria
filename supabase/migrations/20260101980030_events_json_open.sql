-- M2i.1: internal.event_json for open events. Copied from its latest body (20260101930300_events_past_import.sql) and changed only to
--  * add needsDetails, revision and addedByMember (= open_added);
--  * for an open_added event return createdBy, organizerId and organizer only to its creator and to event.update holders in scope
--    (null for everyone else; organizerId equals the creator, so it is hidden with them);
--  * for an open_added event return the organizer notes only to event.update holders (the creator is the organizer and must not see them).
-- Nothing else changes. The grants of the function are kept by create or replace.

create or replace function internal.event_json(p_event public.events, p_with_notes boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_my text;
  v_manager boolean;
  v_notes jsonb := '[]'::jsonb;
  v_translations jsonb := '{}'::jsonb;
  v_photos jsonb;
  v_hide boolean;
begin
  select r.status into v_my from public.rsvps r where r.event_id = p_event.id and r.user_id = v_uid;
  v_manager := app.can_obj('event.update', p_event.chapter_id);
  -- an event a member added: its creator (and organizer) is shown only to that creator and to the managers
  v_hide := p_event.open_added and not v_manager and p_event.created_by is distinct from v_uid;
  -- the creator is the organizer of such an event, which must not unlock the managers' notes
  if p_with_notes and internal.can_see_event_notes(p_event) and (v_manager or not p_event.open_added) then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', n.id, 'authorId', n.author_id, 'body', n.body,
             'createdAt', internal.iso(n.created_at)) order by n.created_at, n.id), '[]'::jsonb)
      into v_notes from public.event_notes n where n.event_id = p_event.id;
  end if;
  -- The gallery: every photo for the detail read, only the cover for list items (photoCount tells the rest).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', x.id, 'path', x.path, 'position', x.position,
           'caption', internal.loc(x.caption_en, x.caption_bg)) order by x.position, x.id), '[]'::jsonb)
    into v_photos
    from (select ph.id, ph.path, ph.position, ph.caption_en, ph.caption_bg from public.event_photos ph
           where ph.event_id = p_event.id order by ph.position, ph.id limit case when p_with_notes then 200 else 1 end) x;
  if btrim(p_event.title_en || p_event.summary_en || p_event.description_en) <> '' then
    v_translations := v_translations || pg_catalog.jsonb_build_object('en', pg_catalog.jsonb_build_object(
      'title', p_event.title_en, 'summary', p_event.summary_en, 'description', p_event.description_en));
  end if;
  if btrim(p_event.title_bg || p_event.summary_bg || p_event.description_bg) <> '' then
    v_translations := v_translations || pg_catalog.jsonb_build_object('bg', pg_catalog.jsonb_build_object(
      'title', p_event.title_bg, 'summary', p_event.summary_bg, 'description', p_event.description_bg));
  end if;
  return pg_catalog.jsonb_build_object(
    'id', p_event.id,
    'status', p_event.status,
    'scope', p_event.scope,
    'chapterId', p_event.chapter_id,
    'category', p_event.category,
    'translations', v_translations,
    'translationStatus', pg_catalog.jsonb_build_object('en', p_event.translation_status_en, 'bg', p_event.translation_status_bg),
    'startsAt', internal.iso(p_event.starts_at),
    'endsAt', internal.iso(p_event.ends_at),
    'registrationDeadline', internal.iso(p_event.registration_deadline),
    'location', pg_catalog.jsonb_build_object(
      'name', internal.loc(p_event.location_name_en, p_event.location_name_bg),
      'address', internal.loc(p_event.address_en, p_event.address_bg),
      'online', p_event.online,
      'url', case when v_manager or v_my in ('going', 'maybe') then p_event.location_url else null end),
    'organizerId', case when v_hide then null else p_event.organizer_id end,
    'capacity', p_event.capacity,
    'participantVisibility', p_event.participant_visibility,
    'obligatoryDay', p_event.obligatory_day,
    'notes', v_notes,
    'cancelledReason', p_event.cancelled_reason,
    'cancelledAt', internal.iso(p_event.cancelled_at),
    'publishedAt', internal.iso(p_event.published_at),
    'imageUrl', p_event.image_path,
    'datePrecision', p_event.date_precision,
    'photoCount', (select count(*) from public.event_photos ph where ph.event_id = p_event.id),
    'photos', v_photos,
    'needsDetails', p_event.needs_details,
    'revision', p_event.revision,
    'addedByMember', p_event.open_added,
    'createdBy', case when v_hide then null else p_event.created_by end,
    'createdAt', internal.iso(p_event.created_at),
    'updatedAt', internal.iso(p_event.updated_at),
    'organizer', case when v_hide then null else internal.person_ref(p_event.organizer_id) end,
    'chapterName', (select internal.loc(c.name_en, c.name_bg) from public.chapters c where c.id = p_event.chapter_id),
    'myRsvp', v_my,
    'totals', internal.event_totals(p_event.id));
end $$;
