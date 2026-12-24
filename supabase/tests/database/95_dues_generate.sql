-- Dues (M2f.1): who owes, what is charged, and that the daily run is repeatable. Fictional people from the dues seed.
begin;
select plan(21);
select tests.set_now('2027-01-10T09:00:00Z');

create function pg_temp.charges(p text) returns text language sql as $$
  select coalesce(string_agg(c.period_start || '..' || c.period_end || ':' || c.amount_cents || ':' || c.state, ' ' order by c.period_start), '')
  from public.dues_charges c join public.person_records r on r.id = c.person_id where r.dem_id = p
$$;

select is(pg_temp.charges('990101'), '2027-01-01..2027-01-31:800:open', 'a monthly payer gets the month at the rate');
select is(pg_temp.charges('990103'), '2027-01-01..2027-03-31:800:open', 'a person turning 21 in January on a quarterly plan pays one month of the quarter');
select is(pg_temp.charges('990109'), '2027-01-01..2027-03-31:2400:open', 'a quarterly plan is charged three months at the quarterly rate');
select is(pg_temp.charges('990104'), '2027-01-01..2027-12-31:9600:open', 'a yearly plan is charged the year');
select is(pg_temp.charges('990107'), '', 'a senior in their twenties owes nothing new');
select is(pg_temp.charges('990108'), '', 'an advisor owes nothing');
select is(pg_temp.charges('990130'), '', 'a person without a DeM ID is not charged');
select is((select count(*)::int from public.dues_charges c join public.person_records r on r.id = c.person_id where r.dem_id = '990105'), 1, 'a person without a birth date is charged');

-- the run is repeatable
create temp table before_run on commit drop as select count(*) n from public.dues_charges;
select internal.dues_run_daily('2027-01-05', false);
select is((select count(*) from public.dues_charges), (select n from before_run), 'a second run with the same date adds nothing');
select internal.dues_run_daily('2027-01-10', false);
select is((select count(*) from public.dues_charges), (select n from before_run), 'nor does a later day in the same month');

-- the next month, with ahead generation
select tests.set_now('2027-01-28T09:00:00Z');
select internal.dues_run_daily('2027-01-28', false);
select is(pg_temp.charges('990101'), '2027-01-01..2027-01-31:800:open 2027-02-01..2027-02-28:800:open', 'the next month is charged ahead of its first day');
select is(pg_temp.charges('990103'), '2027-01-01..2027-03-31:800:open', 'but not after the 21st birthday month');
select tests.set_now('2027-03-25T09:00:00Z');
select internal.dues_run_daily('2027-03-25', false);
select is(pg_temp.charges('990109'), '2027-01-01..2027-03-31:2400:open 2027-04-01..2027-06-30:2400:open', 'a quarterly plan is charged the next quarter shortly before it');
select is(pg_temp.charges('990103'), '2027-01-01..2027-03-31:800:open', 'and the one past 21 still not');

-- a changed rate applies from its date only
select tests.set_now('2027-01-10T09:00:00Z');
select lives_ok($$select tests.rows_as('u-admin', 'select public.dues_set_rates(date ''2027-04-01'', 1000, 3000, 12000) r')$$, 'the sysadmin sets a later rate');
select ok(tests.throws_code('u-admin', 'select public.dues_set_rates(date ''2027-04-01'', 1000, 3000, 12000)', 'PT409'), 'the same date twice is a conflict');
select ok(tests.throws_code('u-admin', 'select public.dues_set_rates(date ''2027-05-01'', -1, 3000, 12000)', 'PT422'), 'a negative rate is invalid');
select is((select (internal.dues_rate_for(date '2027-03-15')).monthly_cents), 800::bigint, 'before the date the old rate');
select is((select (internal.dues_rate_for(date '2027-04-15')).monthly_cents), 1000::bigint, 'after it the new');
select is(internal.dues_amount(1, 2, 1), 1::bigint, 'proration rounds a half up');
select is(internal.dues_amount(100, 3, 1), 33::bigint, 'and a third down');
select * from finish();
rollback;
