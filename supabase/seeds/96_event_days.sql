-- Obligatory-day tags on three seeded events, mirroring the tags of the mock seed (M2b.1):
--   ev-ch1-day-of-comfort -> comfort   (event 3 of 40_events.sql, "Day of Comfort: care home visit")
--   ev-ch1-past-parents-evening -> parents   (event 10, "Parents evening")
--   ev-ch2-past-wreath -> patriots   (event 15, "Wreath laying")
-- Events are guarded by internal.require_audit; the seed gate exempts this file.
-- SET LOCAL: the gate must still be on when the deferred audit guard runs at commit; it reverts on commit.
set local dm.seeding = 'on';

update public.events set obligatory_day = 'comfort' where id = 'e2000000-0000-4000-8000-000000000003';
update public.events set obligatory_day = 'parents' where id = 'e2000000-0000-4000-8000-000000000010';
update public.events set obligatory_day = 'patriots' where id = 'e2000000-0000-4000-8000-000000000015';
