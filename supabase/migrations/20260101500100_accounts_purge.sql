-- Scheduled cleanup: public.purge_expired_accounts_data() (…500040) deletes signup drafts that expired
-- more than a day ago and stale rate-limit counters. The pg_cron schedule exists only where the
-- extension is installed (hosted Supabase); the database-only stack and CI skip it, and the edge
-- function scheduler can call the same function.
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    execute $cron$select cron.schedule('accounts-purge', '17 3 * * *', 'select public.purge_expired_accounts_data()')$cron$;
  end if;
end $$;
