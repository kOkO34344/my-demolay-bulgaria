-- Comms: notification_broadcast, the audited officer broadcast.
-- Audience is resolved server-side (never from the client): active members of the chapter (or all
-- active members for a national broadcast) minus the sender. Pending, suspended and expelled users
-- are never included.

-- Audience of a broadcast. Internal; called by the RPC and by the seed.
create function internal.broadcast_audience(p_scope text, p_chapter uuid, p_sender uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(m.user_id order by m.user_id), '{}'::uuid[])
    from public.members m
   where m.status = 'active'
     and m.user_id <> p_sender
     and (p_scope = 'national' or m.chapter_id = p_chapter)
$$;

-- How many of the users have the channel ('inApp' or 'email') switched on for the category, using the
-- stored preferences or the defaults when there is no row.
create function internal.pref_enabled_count(p_users uuid[], p_category text, p_channel text) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int
    from pg_catalog.unnest(coalesce(p_users, '{}'::uuid[])) u
    left join public.notification_prefs p on p.user_id = u
   where coalesce(((coalesce(p.categories, (internal.default_notification_prefs()) -> 'categories')) -> p_category ->> p_channel)::boolean, false)
$$;

create function public.notification_broadcast(
  p_request_id uuid, p_audience jsonb, p_category text, p_title jsonb, p_body jsonb, p_link jsonb default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_scope text;
  v_chapter uuid;
  v_title jsonb;
  v_body jsonb;
  v_link jsonb;
  v_lang text;
  v_text text;
  v_row public.notification_broadcasts%rowtype;
  v_audience uuid[];
  v_inapp int;
  v_email int;
  v_notified int;
  v_id uuid;
begin
  -- 0 identity and idempotency
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_request_id is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('requestId', 'required'));
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'notification.broadcast');

  -- 1 audience shape and chapter
  if pg_catalog.jsonb_typeof(p_audience) is distinct from 'object' or (p_audience ->> 'scope') not in ('chapter', 'national') then
    perform internal.raise_validation('comms.errors.invalidAudience', pg_catalog.jsonb_build_object('audience', 'scope'));
  end if;
  v_scope := p_audience ->> 'scope';
  if v_scope = 'chapter' then
    v_chapter := internal.try_uuid(p_audience ->> 'chapterId');
    if v_chapter is null or not exists (select 1 from public.chapters c where c.id = v_chapter) then
      perform internal.raise_validation('messages.validation.unknownChapter', pg_catalog.jsonb_build_object('audience.chapterId', 'messages.validation.unknownChapter'));
    end if;
  end if;

  -- 3 authorize
  if v_scope = 'national' then
    if not app.can_national('notification.send.national') then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
    end if;
  elsif not app.can_in_chapter('notification.send.chapter', v_chapter) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;

  -- 1 (continued) content validation
  if p_category is null or p_category not in ('announcements', 'events', 'resources', 'chapter') then
    perform internal.raise_validation('comms.errors.invalidCategory', pg_catalog.jsonb_build_object('category', 'invalid'));
  end if;
  foreach v_lang in array array['en', 'bg'] loop
    if pg_catalog.jsonb_typeof(p_title) is distinct from 'object' or pg_catalog.jsonb_typeof(p_title -> v_lang) is distinct from 'string'
       or pg_catalog.btrim(p_title ->> v_lang) = '' then
      perform internal.raise_validation('comms.errors.localizedRequired', pg_catalog.jsonb_build_object('title', v_lang));
    end if;
    if pg_catalog.char_length(p_title ->> v_lang) > app.limit('LIMIT_TITLE') then
      perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('title', pg_catalog.jsonb_build_object('count', app.limit('LIMIT_TITLE'))));
    end if;
    if pg_catalog.jsonb_typeof(p_body) is distinct from 'object' or pg_catalog.jsonb_typeof(p_body -> v_lang) is distinct from 'string'
       or pg_catalog.btrim(p_body ->> v_lang) = '' then
      perform internal.raise_validation('comms.errors.localizedRequired', pg_catalog.jsonb_build_object('body', v_lang));
    end if;
    if pg_catalog.char_length(p_body ->> v_lang) > app.limit('LIMIT_NOTE') then
      perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('body', pg_catalog.jsonb_build_object('count', app.limit('LIMIT_NOTE'))));
    end if;
  end loop;
  v_title := internal.loc(pg_catalog.btrim(p_title ->> 'en'), pg_catalog.btrim(p_title ->> 'bg'));
  v_body := internal.loc(pg_catalog.btrim(p_body ->> 'en'), pg_catalog.btrim(p_body ->> 'bg'));
  if p_link is not null and pg_catalog.jsonb_typeof(p_link) <> 'null' then
    if pg_catalog.jsonb_typeof(p_link) <> 'object' then
      perform internal.raise_validation('dbCore.errors.invalidLink', pg_catalog.jsonb_build_object('link', 'object'));
    end if;
    v_text := p_link ->> 'to';
    if pg_catalog.jsonb_typeof(p_link -> 'to') is distinct from 'string'
       or not coalesce(v_text = '/' or v_text ~ '^/[^/\s]', false) then
      perform internal.raise_validation('dbCore.errors.invalidLink', pg_catalog.jsonb_build_object('link', 'to'));
    end if;
    if pg_catalog.jsonb_typeof(p_link -> 'entityType') is distinct from 'string' or (p_link ->> 'entityType') !~ '^[a-z_]{1,40}$'
       or pg_catalog.jsonb_typeof(p_link -> 'entityId') is distinct from 'string'
       or pg_catalog.char_length(p_link ->> 'entityId') not between 1 and 100 then
      perform internal.raise_validation('dbCore.errors.invalidLink', pg_catalog.jsonb_build_object('link', 'entity'));
    end if;
    v_link := pg_catalog.jsonb_build_object('to', v_text, 'entityType', p_link ->> 'entityType', 'entityId', p_link ->> 'entityId');
  end if;

  -- replay: nothing is written; the result is rebuilt from the stored broadcast row
  if v_replay then
    select * into v_row from public.notification_broadcasts b where b.sent_by = v_uid and b.request_id = p_request_id;
    if not found then
      perform internal.raise_not_found('dbCore.errors.notFound');
    end if;
    return pg_catalog.jsonb_build_object('recipientCount', v_row.recipient_count, 'emailCount', v_row.email_count);
  end if;

  -- rate limit per sender per hour (serialized per sender)
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('broadcast:' || v_uid::text));
  if (select count(*) from public.notification_broadcasts b
       where b.sent_by = v_uid and b.created_at > internal.now() - interval '1 hour') >= app.limit('BROADCAST_PER_HOUR') then
    perform internal.raise_conflict('comms.errors.rateLimited');
  end if;

  -- 5 write: broadcast row (counts computed from the effective preferences, as notify_users applies them)
  v_audience := internal.broadcast_audience(v_scope, v_chapter, v_uid);
  v_inapp := internal.pref_enabled_count(v_audience, p_category, 'inApp');
  v_email := internal.pref_enabled_count(v_audience, p_category, 'email');
  insert into public.notification_broadcasts (request_id, sent_by, scope, chapter_id, category, title, body, link, recipient_count, email_count)
  values (p_request_id, v_uid, v_scope, v_chapter, p_category, v_title, v_body, v_link, v_inapp, v_email)
  returning id into v_id;

  -- 6 audit (same transaction, before the notify)
  perform internal.audit_append('notification.broadcast', 'notification', v_id::text, v_chapter, null,
    case when v_inapp = 1 then 'messages.audit.broadcast_one' else 'messages.audit.broadcast_other' end,
    pg_catalog.jsonb_build_object('title', v_title, 'count', v_inapp),
    pg_catalog.jsonb_build_object('broadcastId', v_id, 'scope', v_scope, 'category', p_category,
                                  'recipientCount', v_inapp, 'emailCount', v_email),
    null, false, p_request_id);

  -- 7 notify the audience
  v_notified := internal.notify_users(v_audience, p_category, 'comms.notifications.broadcast',
    pg_catalog.jsonb_build_object('title', v_title, 'body', v_body), v_link, null, null, v_id);
  if v_notified <> v_inapp then
    update public.notification_broadcasts b set recipient_count = v_notified where b.id = v_id;
  end if;

  -- 8 result
  return pg_catalog.jsonb_build_object('recipientCount', v_notified, 'emailCount', v_email);
end $$;

revoke all on function internal.broadcast_audience(text, uuid, uuid), internal.pref_enabled_count(uuid[], text, text) from public, anon, authenticated;
revoke all on function public.notification_broadcast(uuid, jsonb, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.notification_broadcast(uuid, jsonb, text, jsonb, jsonb, jsonb) to authenticated;
