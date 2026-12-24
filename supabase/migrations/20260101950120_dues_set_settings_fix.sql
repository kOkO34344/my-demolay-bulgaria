-- Fix of dues_set_settings (950070): `v_fields || 'startMonth'` read the literal as a text[] and failed with "malformed
-- array literal" on every key, so no setting could be saved. The field names are now cast to text. Same signature, checks,
-- audit row and answer.
-- Keys: startMonth, generateAheadDays, reminderOffsets, remindersFrom (null clears it), confirmQ18Retention, confirmQ21Receipt.
create or replace function public.dues_set_settings(p_settings jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  v_replay boolean;
  o public.dues_settings%rowtype;
  n public.dues_settings%rowtype;
  v_key text;
  v_fields text[] := '{}';
  v_offsets smallint[];
begin
  if not app.can_anywhere('system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p_settings is null or pg_catalog.jsonb_typeof(p_settings) <> 'object' or p_settings = '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('settings', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p_settings) k loop
    if v_key not in ('startMonth', 'generateAheadDays', 'reminderOffsets', 'remindersFrom', 'confirmQ18Retention', 'confirmQ21Receipt') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'dues.settings_set');
  select * into o from public.dues_settings for update;
  n := o;
  if p_settings ? 'startMonth' then
    n.start_month := internal.try_date(p_settings ->> 'startMonth');
    if n.start_month is null or n.start_month <> pg_catalog.date_trunc('month', n.start_month)::date then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('startMonth', 'invalid'));
    end if;
    if n.start_month <> o.start_month and exists (select 1 from public.dues_charges) then
      perform internal.raise_conflict('dues.errors.startMonthLocked');
    end if;
    v_fields := v_fields || 'startMonth'::text;
  end if;
  if p_settings ? 'generateAheadDays' then
    n.generate_ahead_days := internal.try_int(p_settings ->> 'generateAheadDays');
    if n.generate_ahead_days is null or n.generate_ahead_days not between 0 and 60 then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('generateAheadDays', 'invalid'));
    end if;
    v_fields := v_fields || 'generateAheadDays'::text;
  end if;
  if p_settings ? 'reminderOffsets' then
    if pg_catalog.jsonb_typeof(p_settings -> 'reminderOffsets') <> 'array'
       or pg_catalog.jsonb_array_length(p_settings -> 'reminderOffsets') not between 1 and 8
       or exists (select 1 from pg_catalog.jsonb_array_elements(p_settings -> 'reminderOffsets') e
                   where pg_catalog.jsonb_typeof(e) <> 'number' or e::text !~ '^-?[0-9]{1,3}$') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('reminderOffsets', 'invalid'));
    end if;
    select pg_catalog.array_agg(e::text::smallint order by ord) into v_offsets
      from pg_catalog.jsonb_array_elements(p_settings -> 'reminderOffsets') with ordinality t (e, ord);
    n.reminder_offsets := v_offsets;
    v_fields := v_fields || 'reminderOffsets'::text;
  end if;
  if p_settings ? 'remindersFrom' then
    if p_settings -> 'remindersFrom' = 'null'::jsonb then
      n.reminders_from := null;
    else
      n.reminders_from := internal.try_date(p_settings ->> 'remindersFrom');
      if n.reminders_from is null then
        perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('remindersFrom', 'invalid'));
      end if;
    end if;
    v_fields := v_fields || 'remindersFrom'::text;
  end if;
  if p_settings ? 'confirmQ18Retention' then
    if pg_catalog.jsonb_typeof(p_settings -> 'confirmQ18Retention') <> 'boolean' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('confirmQ18Retention', 'invalid'));
    end if;
    n.confirm_q18_retention := (p_settings ->> 'confirmQ18Retention')::boolean;
    v_fields := v_fields || 'confirmQ18Retention'::text;
  end if;
  if p_settings ? 'confirmQ21Receipt' then
    if pg_catalog.jsonb_typeof(p_settings -> 'confirmQ21Receipt') <> 'boolean' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('confirmQ21Receipt', 'invalid'));
    end if;
    n.confirm_q21_receipt := (p_settings ->> 'confirmQ21Receipt')::boolean;
    v_fields := v_fields || 'confirmQ21Receipt'::text;
  end if;
  if not v_replay then
    update public.dues_settings set start_month = n.start_month, generate_ahead_days = n.generate_ahead_days,
           reminder_offsets = n.reminder_offsets, reminders_from = n.reminders_from,
           confirm_q18_retention = n.confirm_q18_retention, confirm_q21_receipt = n.confirm_q21_receipt,
           updated_by = v_uid, updated_at = internal.now() where id;
    perform internal.audit_append('dues.settings_set', 'dues_setting', 'true', null, null, 'dues.audit.settingsSet', '{}',
      pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields)), v_uid, false, p_request_id);
  end if;
  select * into n from public.dues_settings;
  return pg_catalog.jsonb_build_object('startMonth', n.start_month, 'generateAheadDays', n.generate_ahead_days,
    'reminderOffsets', pg_catalog.to_jsonb(n.reminder_offsets), 'remindersFrom', n.reminders_from,
    'confirmQ18Retention', n.confirm_q18_retention, 'confirmQ21Receipt', n.confirm_q21_receipt);
end $$;
