# Operations SQL

SQL that is applied to one environment by hand or by a script, and is not a migration.

## `schedules.sql`

Makes the database call the edge functions on time (`pg_cron` starts, `pg_net` sends, Vault holds
the address and the key). All times are UTC.

| Job | When | Calls |
|---|---|---|
| `dm-outbox` | every minute | `send-outbox`, immediate |
| `dm-digest-daily` | 04:00 daily | `send-outbox`, daily digests |
| `dm-digest-weekly` | 04:00 Monday | `send-outbox`, weekly digests |
| `dm-digest-daily-retry`, `dm-digest-weekly-retry` | minute 20, 05:00 to 18:00 | digests an earlier run could not send |
| `dm-audit-checkpoint` | 02:30 | `scheduled`, `audit-checkpoint` |
| `dm-purge` | 03:17 | `scheduled`, `purge` |
| `dm-sweep-storage` | 03:40 | `scheduled`, `sweep-storage` |
| `dm-auth-orphans` | 03:55 | `scheduled`, `auth-orphans` |
| `dm-senior-transition` | 01:10 UTC (03:10 in Sofia in winter) | `scheduled`, `senior-transition` |
| `dm-dues-daily` | 05:00 | `scheduled`, `dues-daily` (charges, voids, reminders; M2f) |

### Apply

```sh
export SCHEDULE_PROJECT_URL=https://<ref>.supabase.co
export SCHEDULE_DB_URL='postgresql://postgres.<ref>:<password>@<pooler host>:5432/postgres'
export SCHEDULER_KEY=...   # the same value as the function secret
scripts/apply-schedules.sh
```

Use the **session pooler** address (Dashboard, Connect): the Free plan's direct database host is
IPv6 only. Applying again is safe and is how a changed time or key takes effect.

Without `psql`, run `scripts/apply-schedules.sh --dry-run`, paste the output into the dashboard's SQL
editor and replace `<project_url>` and `<scheduler_key>` there. Do not save that query.

On a local full stack the database reaches the API as `http://kong:8000`.

A paused project runs no cron. If the Free plan does not offer `pg_cron`, `pg_net` or Vault, the
functions are called by a GitHub scheduled workflow instead; they do not change.

### The scheduler key

`SCHEDULER_KEY` is a second secret, accepted by `send-outbox` and `scheduled` only, and it is the
only key on the cron path. `pg_net` keeps the header of a request, decrypted, in
`net.http_request_queue` until the request is sent, so a database role that can log in can read it
for that moment. A leaked scheduler key can start those two functions and nothing else. The owner's
own calls and the tests use `CRON_SECRET`, which is never stored in the database.

To rotate it: set a new random `SCHEDULER_KEY` in the function secrets, then run
`scripts/apply-schedules.sh` with the same value. Calls between the two steps are refused (401) and
the next run picks the work up.

### Checking

```sql
select jobname, schedule, active from cron.job order by jobname;
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 20;
select job, ok, summary, finished_at from public.job_runs order by id desc limit 20;
```
