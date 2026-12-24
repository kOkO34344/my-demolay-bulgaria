# Staging

Staging is a copy of My DeMolay Bulgaria for testing, at a public address that is never indexed. It holds
**fictional data only**. Never type a real person's name, email address or phone number into it.

Nothing here needs a paid plan. All commands run from the repository folder.

## Environments

| | Local | Staging | Production (later, M6) |
|---|---|---|---|
| Address | `http://localhost:5173` | the Vercel project address | `my.demolay.bg` (to be confirmed) |
| Supabase project | a Docker stack per slot | `my-demolay-bulgaria`, Frankfurt, Free | a second project (Pro) |
| Vercel project | none | one, Production Branch `staging` | a second one, from `main` |
| `DM_ENV` | `local` | `staging` | `production` |
| Email and SMS | sinks | sinks, then Gmail for listed addresses | Gmail and an SMS provider (sinks are refused) |
| Data | seeds | fictional seeds, rebuilt at every `apply` | real members, never seeds |

## The commands

| Command | What it does |
|---|---|
| `scripts/staging.sh check` | says what is present and what is missing, and tests the database connection |
| `scripts/staging.sh link` | links the Supabase CLI to the staging project |
| `scripts/staging.sh apply` | **deletes** the staging database and loads the migrations and the fictional seeds again, then gives every fictional member a random password. Asks you to type the project reference (`--confirm <reference>` answers it). `--rotate` replaces all passwords |
| `scripts/staging.sh functions` | deploys the edge functions |
| `scripts/staging.sh secrets` | sends the function settings to Supabase. `--generate` creates the random secrets |
| `scripts/staging.sh auth-config` | applies the sign-in settings. `--dry-run` only shows the differences |
| `scripts/staging.sh schedules` | creates the cron jobs. `--dry-run` prints the SQL with the values hidden |
| `scripts/staging.sh gate` | runs the staging gate and checks the address (headers, robots, keys) |
| `scripts/staging.sh status` | lists what is deployed |
| `npm run staging:inbox -- <address or phone>` | shows the newest codes sent to that address |

Every command refuses to run when `STAGING_PROJECT_REF` is empty, equals `PRODUCTION_PROJECT_REF`, or
(except `check`, `link` and the inbox) is not the project the CLI is linked to. No command prints a secret.

## First set-up (the owner's steps, in order)

1. **Supabase project.** It exists already (`my-demolay-bulgaria`, Central EU, Free, sign-ups off,
   automatic deploys from GitHub off). Check that its database password is in your password manager
   (Database, Settings can set a new one). Note the **project reference**, the part of the dashboard
   address after `/project/`.
2. **Access token.** Dashboard, Account, Access Tokens: create `demolay-staging-cli` and save it in the
   password manager.
3. **Local settings file.** Create `.env.staging.local` in the repository folder (git ignores it):

   ```
   STAGING_PROJECT_REF=<reference>
   SUPABASE_ACCESS_TOKEN=<token>
   SUPABASE_DB_PASSWORD=<database password>
   ```

   Never paste these into a chat or into a file that git tracks.
4. **Vercel project.** Add New Project, import the GitHub repository, set **Root Directory** to
   `apps/member`, framework Vite. Settings, Git: **Production Branch** `staging`, and "Ignored Build Step"
   `[ "$VERCEL_GIT_COMMIT_REF" != "staging" ]`. Settings, Deployment Protection: turn **Vercel
   Authentication off** (staging has only fictional data and is `noindex`). Note the project address.
5. **Create the `staging` branch** from `main`. Later you move it forward with
   `git push origin main:staging`.
6. **Vercel environment variables** (Production scope), and nothing else from Supabase:

   ```
   VITE_DATA_SOURCE=supabase
   VITE_DEMO_MODE=false
   VITE_FUNCTIONS_ENABLED=true
   VITE_SUPABASE_URL=https://<reference>.supabase.co
   VITE_SUPABASE_ANON_KEY=<the publishable (anon) key from Dashboard, Settings, API>
   ```

   **Never put the secret or service-role key in Vercel or in a `VITE_` variable.** Without
   `VITE_FUNCTIONS_ENABLED=true`, signup, downloads and invitation emails say "not connected yet".
   Do not set `VITE_PHONE_VERIFICATION`: staging confirms people with the email code only, as at launch
   (DECISIONS 2026-12-23), and `gate` checks that no text message is sent.
7. **Settings and first apply.** Add these lines to `.env.staging.local`:

   ```
   DM_ENV=staging
   EMAIL_PROVIDER=sink
   SMS_PROVIDER=sink
   APP_ORIGINS=https://<your Vercel address>
   EMAIL_FROM=
   AUDIT_CHECKPOINT_EMAIL_TO=<your email>
   ALERT_EMAIL_TO=<your email>
   ```

   Then run `scripts/staging.sh check`, `scripts/staging.sh link`, `scripts/staging.sh apply`. Later every
   `apply` rebuilds staging the same way and **everything testers entered is lost**; the passwords stay.
   Then run `scripts/staging.sh secrets --generate` (creates `CODE_HMAC_PEPPER`, `CRON_SECRET`,
   `SCHEDULER_KEY`, `SINK_VIEW_TOKEN`, `SEND_EMAIL_HOOK_SECRET`, `SEND_SMS_HOOK_SECRET` in
   `.env.staging.local`; copy them into your password manager) and then `scripts/staging.sh secrets`.
8. **Deploy the functions:** `scripts/staging.sh functions`. It bundles on Supabase's servers; if that
   fails it tries with Docker, which then has to be running (a Docker bundle of `signup` is too large for the
   platform and answers 413, so read the first error).
9. **Sign-in settings:** `scripts/staging.sh auth-config --dry-run`, read the differences, then
   `scripts/staging.sh auth-config`. If a field name is rejected, send Claude the printed line.
9a. **Content Security Policy host.** `apps/member/vercel.json` lets the browser talk to and load images from one
   Supabase project, the production one, and nothing else. For staging, make a throwaway branch that names your
   staging project instead, and publish that branch as `staging` (instead of `main:staging` in step 10): switch to
   a new branch, run `sed -i '' "s/acysokrrrlhdkurbooqu/$STAGING_PROJECT_REF/g" apps/member/vercel.json` (on Linux
   drop the `''`), commit, and force-push that branch to the remote branch `staging`.
   Never merge that commit into `main`. Without it the staging app loads, but sign-in and images are blocked
   by the browser. The sign-up human check (Turnstile) needs nothing for staging: with no keys it is skipped.
10. **Turn on the app:** `git push origin main:staging`. When Vercel has built, open the address in a
    private window and check that there is no Vercel login page.
11. **Scheduler.** Dashboard, Database, Extensions: enable `pg_cron`, `pg_net` and `supabase_vault` (if one
    is missing on the Free plan, tell Claude). Then run `scripts/staging.sh schedules`. It needs `psql`
    (`brew install libpq`); without it, run `scripts/staging.sh schedules --dry-run`, paste the output into
    the dashboard's SQL editor, fill in the two values and do not save the query
    (`supabase/ops/README.md`). A paused project runs no cron.
12. **Gate:** `scripts/staging.sh gate`. It prints PASS or FAIL for each step; send Claude any FAIL. Then
    open the address on your phone and sign in as `member.demo`.
13. **Read the codes:** `npm run staging:inbox -- <address or phone>`. Pass them on to the testers. Give
    testers non-admin accounts only; their passwords are in `.env.staging.local`.
14. **GitHub settings (once).** Settings, Environments: create `staging` with you as required reviewer and
    a deployment-branch rule limited to `main`. Add the secrets listed below. Settings, Code security:
    turn on **secret scanning and push protection**. Once a production project exists, add
    `PRODUCTION_PROJECT_REF` to the environment's secrets, so the workflow can refuse it. Check that `e2e-supabase` and `db` are required
    checks on `main`.
15. **Backups.** The Free plan has none. Staging holds only fictional data and is rebuilt with `apply`
    (`scripts/staging.sh status` repeats this).

## Deploying from GitHub (optional)

The workflow `deploy-staging` (Actions, Run workflow) is started by hand, only from `main`, and waits
for your approval. `what` is `migrations`, `functions` or `all`; the gate always runs. It does the same
as the commands above, without `secrets`.

## Secrets and settings

| Name | Where it lives | Who sets it |
|---|---|---|
| `STAGING_PROJECT_REF` | `.env.staging.local`, GitHub `staging` | owner |
| `PRODUCTION_PROJECT_REF` | `.env.staging.local`, GitHub `staging`, once production exists | owner |
| `SUPABASE_ACCESS_TOKEN` | `.env.staging.local`, GitHub `staging` | owner |
| `SUPABASE_DB_PASSWORD` | `.env.staging.local`, GitHub `staging` | owner |
| `CODE_HMAC_PEPPER`, `CRON_SECRET`, `SCHEDULER_KEY`, `SINK_VIEW_TOKEN`, `SEND_EMAIL_HOOK_SECRET`, `SEND_SMS_HOOK_SECRET` | `.env.staging.local`, Supabase function secrets | `secrets --generate` |
| `SINK_VIEW_TOKEN` (also) | GitHub `staging` | owner, copied from the file |
| `PERSONA_PASSWORDS` | `.env.staging.local`, GitHub `staging` | `apply`; owner copies it (without the outer quotes) |
| `GMAIL_APP_PASSWORD` | `.env.staging.local`, Supabase function secrets | owner, from the Google account |
| `FUNCTION_SECRETS` | GitHub `staging` | owner: the lines of `.env.staging.local` with the function settings named below (including the six generated secrets), as one multi-line secret |
| `VITE_*` | Vercel | owner (public values only) |

The scheduler's only key is `SCHEDULER_KEY`; the cron jobs never hold `CRON_SECRET`.

Function settings `secrets` sends when they have a value: `DM_ENV`, `EMAIL_PROVIDER`, `SMS_PROVIDER`,
`EMAIL_FROM`, `EMAIL_FROM_NAME`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `APP_ORIGINS` (the first one is the base of the links in emails and the site address of
sign-in), `AUDIT_CHECKPOINT_EMAIL_TO`, `ALERT_EMAIL_TO`, `STAGING_MAIL_ALLOWLIST`, `RESEND_API_KEY`,
`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `CLIENT_IP_HEADER`, `EMAIL_DAILY_MAX`,
`EMAIL_SYSTEM_RESERVE`, `SMS_ENABLED`, `SMS_DAILY_MAX_SIGNUP`, `SMS_DAILY_MAX_ACCOUNT`,
`SMS_IP_DAILY_MAX`, `SMS_PER_NUMBER_PER_HOUR`, `SMS_ALERT_PERCENT`, `SMS_CODE_MINUTES`, `OUTBOX_BATCH`.

Optional settings of the scripts: `STAGING_DB_URL` (the session pooler address, from Dashboard, Connect,
when `link` did not leave one), `STAGING_DB_CA_FILE` (the certificate from Dashboard, Database, to verify
the database connection; without it the connection is encrypted but the server is not verified) and
`STAGING_URL` (an address other than the first `APP_ORIGINS` for the address check).

**Changing a secret.** Delete its line in `.env.staging.local`, run `secrets --generate`, then what uses it:
hook secrets need `auth-config`, `SCHEDULER_KEY` needs `schedules`. `CODE_HMAC_PEPPER` only protects
signups in progress (30 minutes), so change it when nobody is signing up.
GitHub keeps its own copy: before you run the deploy workflow again, replace the GitHub `staging` secret
`FUNCTION_SECRETS` (and `SINK_VIEW_TOKEN`, if it changed) with the new values. Otherwise the workflow
writes the old ones back, and sign-in codes and scheduled jobs stop working.

## When a step fails

| What you see | What to do |
|---|---|
| "The linked project is not STAGING_PROJECT_REF" | `scripts/staging.sh link` |
| "apply needs a clean tree" | commit or remove your changes, then run again |
| `apply` fails after the database reset | staging is not usable yet: fix what it says and run `apply` again |
| "The persona passwords failed" | do not hand staging out; run `apply` again |
| Database connection fails | the direct database host is IPv6 only: set `STAGING_DB_URL` to the **session pooler**, or use the dashboard's SQL editor |
| `auth-config` names a field | send Claude the printed line |
| Functions fail to deploy | start Docker and run `functions` again |
| `schedules` says `psql` is missing | `brew install libpq`, or use `--dry-run` and the SQL editor |
| The gate shows FAIL | send Claude the line; for a ritual download failure the gate says to lower `RITUAL_MAX_BYTES` |
| "answered HTTP 401" on the address | turn Vercel Authentication off (step 4) |
| The gate says "signup start answered 429" | the daily limit of codes for one address was reached: every run sends three texts and `SMS_IP_DAILY_MAX` is 5. Set `SMS_IP_DAILY_MAX=50` in `.env.staging.local` while SMS is a sink, run `secrets`, then `gate` again |
| Free project paused | open it in the dashboard and restore it; no cron runs while paused |

## Turning on real providers (settings only)

**Gmail** (the Foundation's account; its own domain can replace it later): turn on 2-step verification for
the Google account and create an **app password** (Google Account, Security, App passwords). Then add to
`.env.staging.local`:

```
EMAIL_PROVIDER=gmail
GMAIL_USER=<the Gmail address>
GMAIL_APP_PASSWORD=<the app password, without spaces>
EMAIL_FROM_NAME=My DeMolay Bulgaria
EMAIL_DAILY_MAX=400
EMAIL_SYSTEM_RESERVE=100
STAGING_MAIL_ALLOWLIST=<the addresses that may receive real mail>
```

Run `scripts/staging.sh secrets` and `scripts/staging.sh gate`. Staging is public, so only listed
addresses get real mail; everything else stays in the sink. Gmail allows about 500 recipients a day, which
the two limits above stay under. Sign-in codes go through the same account (the `send-email` function), so
the SMTP page of the Supabase dashboard stays empty. An outbox row with `smtp_auth_failed` means that the
app password is wrong or revoked: create a new one and run `secrets` again. The waiting emails are kept and
go out within an hour.

**Resend** still works as a provider (`EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM`), but it needs
a domain with DNS records.

**SMS** (when a provider and its data processing agreement are chosen): with Twilio set
`SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` and list the numbers in
`STAGING_MAIL_ALLOWLIST`, then `secrets` and `gate`. Another provider needs one small adapter file.

## Before production (M6)

`scripts/production-gate.sh --before-apply` before the first apply, and `scripts/production-gate.sh` after
launch (read only; it needs `PRODUCTION_DB_URL`, `PRODUCTION_PROJECT_URL` and `CRON_SECRET`). At the first
production apply a file `supabase/.remote-applied` with `{"lastMigration":"<version>"}` is committed; from
then on migrations are made with `supabase migration new`. Staging never writes that file.
