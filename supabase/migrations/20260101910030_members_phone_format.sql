-- Phone format (M4a.2, found by the M4a.0 spike V7): GoTrue stores a phone as E.164 digits without '+', SQL
-- stores it with '+'. sync_member_contact compares and stores the '+' form, so the same number in the two forms
-- is no change. Copied from 20260101000110_auth_integration.sql; only the phone lines differ. The trigger,
-- security definer, search_path and the email branch stay.

create or replace function internal.sync_member_contact() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.members%rowtype;
  v_stored public.member_private%rowtype;
  v_phone text;
begin
  select * into v_member from public.members m where m.user_id = new.id;
  if not found then
    return new;
  end if;
  select * into v_stored from public.member_private p where p.user_id = new.id;
  if not found then
    return new;
  end if;

  -- GoTrue keeps a phone as E.164 digits without '+'; SQL stores it with '+'.
  v_phone := case when coalesce(new.phone, '') <> '' then '+' || pg_catalog.ltrim(new.phone, '+') else null end;
  if v_phone is not null and new.phone_confirmed_at is not null and v_phone is distinct from v_stored.phone then
    update public.member_private set phone = v_phone where user_id = new.id;
    perform internal.audit_append('member.phone_changed', 'member', new.id::text, v_member.chapter_id, new.id,
      'dbCore.audit.phoneChanged', pg_catalog.jsonb_build_object('masked', '***' || pg_catalog.right(v_phone, 2)),
      pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('phone')), null, true);
    perform internal.notify_users(array[new.id], 'account', 'dbCore.notifications.phoneChanged');
  end if;

  if new.email is not null and new.email_confirmed_at is not null
     and lower(new.email) is distinct from lower(coalesce(v_stored.email::text, '')) then
    update public.member_private set email = new.email where user_id = new.id;
    perform internal.audit_append('member.email_changed', 'member', new.id::text, v_member.chapter_id, new.id,
      'dbCore.audit.emailChanged', '{}',
      pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('email')), null, true);
    perform internal.notify_users(array[new.id], 'account', 'dbCore.notifications.emailChanged');
  end if;
  return new;
end $$;

revoke all on function internal.sync_member_contact() from public, anon, authenticated;
