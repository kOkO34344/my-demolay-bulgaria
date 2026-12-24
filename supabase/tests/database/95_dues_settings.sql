-- Dues (M2f.7): the sysadmin saves the settings (dues_set_settings, fixed in 950120) and every saved key is audited by name.
begin;
select plan(9);
select tests.set_now('2027-01-10T09:00:00Z');

create temp table s on commit drop as select
  tests.rows_as('u-admin', 'select public.dues_set_settings(''{"generateAheadDays":10,"reminderOffsets":[-5,3],"remindersFrom":"2027-03-01","confirmQ18Retention":true}''::jsonb) r') -> 0 -> 'r' as saved;
select is((select (saved ->> 'generateAheadDays')::int from s), 10, 'the ahead days are saved');
select is((select saved -> 'reminderOffsets' from s), '[-5, 3]'::jsonb, 'the reminder offsets in order');
select is((select saved ->> 'remindersFrom' from s), '2027-03-01', 'the start of reminders');
select is((select (saved ->> 'confirmQ18Retention')::boolean from s), true, 'and the counsel confirmation');
select is((select metadata -> 'fields' from public.audit_log where action = 'dues.settings_set' order by seq desc limit 1),
          '["generateAheadDays", "reminderOffsets", "remindersFrom", "confirmQ18Retention"]'::jsonb, 'audited with the field names only');

select is(tests.rows_as('u-admin', 'select public.dues_set_settings(''{"remindersFrom":null}''::jsonb) r') -> 0 -> 'r' -> 'remindersFrom', 'null'::jsonb,
          'null clears the start of reminders');
select ok(tests.throws_code('u-admin', 'select public.dues_set_settings(''{"startMonth":"2027-02-01"}''::jsonb)', 'PT409'),
          'the start month is locked once charges exist');
select ok(tests.throws_code('u-admin', 'select public.dues_set_settings(''{"generateAheadDays":99}''::jsonb)', 'PT422'), 'ahead days stay within 0 to 60');
select ok(tests.throws_code('u-admin', 'select public.dues_set_settings(''{"rates":1}''::jsonb)', 'PT422'), 'an unknown key is refused');
select * from finish();
rollback;
