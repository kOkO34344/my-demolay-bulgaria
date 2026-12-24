-- M2i.7: who hears about a new event, and by e-mail. Owner decision 2026-12-24.
--   * A chapter event (published by an officer, or added by a member with add_event) reaches every active member of that chapter
--     who is not a parent (members, seniors, advisors, and holders of a chapter role that covers it), the parents of those members
--     (an open parent_child_links row to a child whose home chapter it is), and every sysadmin.
--   * A national event reaches every active member of every type (parents included), and every sysadmin (who is a member).
--   * The actor is never told. notify_users writes the in-app row at once and queues the e-mail unless the person switched events
--     e-mail off; it only knows accounts, so people without one are never mailed. The sender defers mail past the daily budget.
-- Why the sysadmin was missing before: event_audience kept only people whose HOME chapter or chapter-scoped role assignment covers
-- the event, and a sysadmin holds a system-scope assignment with no chapter list. Why parents were missing: a parent's own members
-- row carries a chapter that need not be the child's, and the link table was never read.

-- Active non-parent members of a chapter: home chapter, or an open role assignment that lists it.
create function internal.event_chapter_people(p_chapter uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(distinct m.user_id order by m.user_id), '{}'::uuid[])
    from public.members m
   where m.status = 'active' and m.member_type <> 'parent'
     and (m.chapter_id = p_chapter
          or exists (select 1 from public.role_assignments ra
                      where ra.user_id = m.user_id and ra.ended_at is null and p_chapter = any (ra.chapter_ids)))
$$;

-- Active parents with an open link to an active child whose home chapter is p_chapter.
create function internal.event_chapter_parents(p_chapter uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(distinct p.user_id order by p.user_id), '{}'::uuid[])
    from public.parent_child_links l
    join public.members p on p.user_id = l.parent_id and p.status = 'active' and p.member_type = 'parent'
    join public.members c on c.user_id = l.child_id and c.status = 'active' and c.member_type <> 'parent'
   where l.ended_at is null and c.chapter_id = p_chapter
$$;

-- Every active holder of the sysadmin role.
create function internal.event_sysadmins() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(distinct m.user_id order by m.user_id), '{}'::uuid[])
    from public.role_assignments ra
    join public.members m on m.user_id = ra.user_id and m.status = 'active'
   where ra.role = 'sysadmin' and ra.ended_at is null
$$;

-- Everyone a published event goes to, the actor (auth.uid()) excluded. Resolved server-side, never from the client.
create or replace function internal.event_audience(p_event_id uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.events%rowtype;
  v_actor uuid := (select auth.uid());
begin
  select * into e from public.events where id = p_event_id;
  if not found then
    return '{}'::uuid[];
  end if;
  if e.chapter_id is null then
    return coalesce((select pg_catalog.array_agg(m.user_id order by m.user_id)
                       from public.members m
                      where m.status = 'active' and m.user_id is distinct from v_actor), '{}'::uuid[]);
  end if;
  return coalesce((select pg_catalog.array_agg(distinct u order by u)
                     from unnest(internal.event_chapter_people(e.chapter_id) || internal.event_chapter_parents(e.chapter_id)
                                 || internal.event_sysadmins()) u
                    where u is distinct from v_actor), '{}'::uuid[]);
end $$;

-- The published-event notification also carries the event id, so the e-mail can link to the event.
create or replace function internal.event_notify_params(p_event public.events) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'eventId', p_event.id,
    'title', internal.event_title(p_event),
    'summary', internal.loc(coalesce(nullif(p_event.summary_en, ''), p_event.summary_bg), coalesce(nullif(p_event.summary_bg, ''), p_event.summary_en)),
    'date', internal.loc(pg_catalog.to_char(p_event.starts_at at time zone 'Europe/Sofia', 'DD.MM.YYYY HH24:MI'),
                         pg_catalog.to_char(p_event.starts_at at time zone 'Europe/Sofia', 'DD.MM.YYYY HH24:MI')))
$$;

revoke all on function internal.event_chapter_people(uuid), internal.event_chapter_parents(uuid), internal.event_sysadmins()
  from public, anon, authenticated;

-- add_event as in 980040, with step 7 widened from the chapter's officers to the whole chapter audience. The caller still sets
-- nothing about status, organizer, created_by, the flags, the image or the participant-list setting.
create or replace function public.add_event(p_input jsonb, p_event_id uuid default null, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_now timestamptz := internal.now();
  r public.events;
  e public.events;
  v_id uuid;
  v_review boolean;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.added');
  if v_replay then
    select a.entity_id::uuid into v_id from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id;
    return internal.event_json(internal.event_load(v_id, false), true);
  end if;

  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'object'));
  end if;
  r := internal.event_parse_input(p_input || '{"participantVisibility":"organizers"}'::jsonb);

  -- 1. authorise: a chapter event of the caller's own chapter (event.add is held at chapter scope)
  if r.scope <> 'chapter' or not app.can_obj('event.add', r.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  -- 2. window
  if r.starts_at < v_now - pg_catalog.make_interval(days => app.limit('EVENT_ADD_MAX_DAYS_BACK'))
     or r.starts_at > v_now + pg_catalog.make_interval(days => app.limit('EVENT_ADD_MAX_DAYS_AHEAD')) then
    perform internal.raise_validation('eventsOpenDb.errors.dateWindow', pg_catalog.jsonb_build_object('startsAt', 'eventsOpenDb.errors.dateWindow'));
  end if;
  -- 3. abuse guard
  perform internal.rate_limit_hit('event_add', v_uid::text, app.limit('EVENT_ADD_PER_HOUR'));
  if (select count(*) from public.events x
       where x.created_by = v_uid and x.open_added and x.created_at > v_now - interval '24 hours') >= app.limit('EVENT_ADD_PER_DAY') then
    perform internal.raise_conflict('eventsOpenDb.errors.dailyLimit');
  end if;
  if (select count(*) from public.events x
       where x.chapter_id = r.chapter_id and x.open_added and x.status <> 'cancelled' and x.ends_at >= v_now)
       >= app.limit('EVENT_OPEN_UPCOMING_PER_CHAPTER') then
    perform internal.raise_conflict('eventsOpenDb.errors.chapterFull');
  end if;

  -- 4. content: one language is enough, no image, the participant list stays with the organizers
  v_review := app.can_obj('translation.review', r.chapter_id);
  r.translation_status_en := internal.events_translation_state(null, null,
    pg_catalog.jsonb_build_object('title', r.title_en, 'summary', r.summary_en, 'description', r.description_en), v_review);
  r.translation_status_bg := internal.events_translation_state(null, null,
    pg_catalog.jsonb_build_object('title', r.title_bg, 'summary', r.summary_bg, 'description', r.description_bg), v_review);

  -- 5. write
  v_id := coalesce(p_event_id, extensions.gen_random_uuid());
  if exists (select 1 from public.events x where x.id = v_id) then
    perform internal.raise_conflict('eventsOpenDb.errors.unavailable');
  end if;
  insert into public.events (id, status, scope, chapter_id, category, title_en, title_bg, summary_en, summary_bg,
    description_en, description_bg, translation_status_en, translation_status_bg, starts_at, ends_at, registration_deadline,
    location_name_en, location_name_bg, address_en, address_bg, online, location_url, organizer_id, created_by, capacity,
    participant_visibility, published_at, open_added, needs_details)
  values (v_id, 'published', 'chapter', r.chapter_id, r.category, r.title_en, r.title_bg, r.summary_en, r.summary_bg,
    r.description_en, r.description_bg, r.translation_status_en, r.translation_status_bg, r.starts_at, r.ends_at, r.registration_deadline,
    r.location_name_en, r.location_name_bg, r.address_en, r.address_bg, r.online, r.location_url, v_uid, v_uid, r.capacity,
    'organizers', v_now, true, false)
  returning * into e;

  -- 6. audit: ids only (no title, no name, no text)
  perform internal.audit_append('event.added', 'event', v_id::text, e.chapter_id, null, 'messages.audit.eventAdded', '{}'::jsonb,
    pg_catalog.jsonb_build_object('eventId', v_id, 'chapterId', e.chapter_id), null, false, p_request_id);
  -- 7. notify (params are ids only: no title, no creator). In-app at once; e-mail too unless the person switched events e-mail off.
  -- No actor is recorded: the notification read returns actorId to the client, which would name the creator to the chapter.
  -- The creator is dropped from every list instead. Three wordings: members and advisors ("your chapter"), parents ("your child's
  -- chapter") and sysadmins outside the chapter (neutral). The three lists are disjoint, so nobody gets two e-mails.
  declare
    v_people uuid[] := pg_catalog.array_remove(internal.event_chapter_people(e.chapter_id), v_uid);
    v_parents uuid[] := (select coalesce(pg_catalog.array_agg(x order by x), '{}'::uuid[])
                           from unnest(internal.event_chapter_parents(e.chapter_id)) x
                          where x is distinct from v_uid and x <> all (internal.event_chapter_people(e.chapter_id)));
    v_admins uuid[] := (select coalesce(pg_catalog.array_agg(x order by x), '{}'::uuid[])
                          from unnest(internal.event_sysadmins()) x
                         where x is distinct from v_uid and x <> all (internal.event_chapter_people(e.chapter_id))
                           and x <> all (internal.event_chapter_parents(e.chapter_id)));
    v_params jsonb := pg_catalog.jsonb_build_object('eventId', v_id, 'chapterId', e.chapter_id);
    v_link jsonb := internal.event_link(v_id);
    v_key text := 'event.added:' || v_id::text;
  begin
    perform internal.notify_users(v_people, 'events', 'messages.notifications.eventAdded', v_params, v_link, null, v_key);
    perform internal.notify_users(v_parents, 'events', 'messages.notifications.eventAddedParent', v_params, v_link, null, v_key);
    perform internal.notify_users(v_admins, 'events', 'messages.notifications.eventAddedAdmin', v_params, v_link, null, v_key);
  end;
  return internal.event_json(e, true);
end $$;
