-- Marks this database as a test environment. Production never has this row; seeds never run there.
set local dm.seeding = 'on';
insert into internal.settings (key, value) values ('env', 'test') on conflict (key) do update set value = excluded.value;
