# Production runbook: the first apply

For the operator who sets up the production Supabase project for the first time. Production is migrated
without seeds, so it starts empty: no member, no system administrator and only the three hidden placeholder
chapters. This runbook takes it from there to a project that holds the real chapters and members.

Run the steps in order. Do not skip one. Every command runs from the repository folder, on your own Mac.

## Before you start

- Work on a clean checkout of the commit the owner approved for production. `git status` shows nothing.
- Keep every secret in the password manager. Never paste one into a chat, a file inside the repository
  or a command line. The commands below read secrets from the shell environment or from a file outside the
  repository.
- Real data stays outside the repository: the eScribe CSV, the ledger, the events CSV and photos, and the
  private chapters file. `npm run check:no-real-data` guards the repository; it cannot see your Downloads folder.
- Tools: Node 22.18 or newer, the Supabase CLI (`supabase --version`), `psql` and `pg_dump`
  (`brew install libpq`), `openssl`.
- Use the **session pooler** address for the database (Dashboard, Connect). The direct host is IPv6 only.
- Production values, written once in your shell for this session. Do not load `.env.staging.local`:

  ```
  export PRODUCTION_PROJECT_REF=<the project reference>
  export PRODUCTION_DB_URL='postgresql://postgres.<ref>:<password>@<pooler host>:5432/postgres'
  ```

  The Supabase CLI also needs an access token and the database password. Type them into your shell only:

  ```
  read -rs SUPABASE_ACCESS_TOKEN && export SUPABASE_ACCESS_TOKEN      # Dashboard, Account, Access Tokens
  read -rs SUPABASE_DB_PASSWORD && export SUPABASE_DB_PASSWORD
  ```

  The CLI refuses to read `supabase/config.jsonc` while the two hook secrets it names are unset, even for
  commands that never use them. Export these **parse-only placeholders** for steps 3, 5 and 6; they are not
  secrets and they are never sent anywhere (the real values go in through the env-file of step 5):

  ```
  ROOT="$PWD" source scripts/lib/local-hook-secrets.sh   # the fake values of supabase/functions/.env.example
  export SEND_EMAIL_HOOK_SECRET SEND_SMS_HOOK_SECRET
  ```

  Check that the reference is the production project and not staging: `echo $PRODUCTION_PROJECT_REF`, then
  compare it with the address in the dashboard.

Stop at the first FAIL or error. Do not continue to the next step; send the printed line to the maintainers.

## 1. Gate before the apply

```
scripts/production-gate.sh --before-apply
```

Expected: every line PASS (no fictional members, no `env` row, no `tests` schema, no `service_gate_probe`).
On an empty project all four pass, because nothing exists yet.

## 2. Backup

The project is empty now, so this dump is the baseline you can restore to. Later applies repeat it.

```
mkdir -p ~/Documents/demolay-backups
pg_dump --format=custom --no-owner --no-privileges \
  --file ~/Documents/demolay-backups/production-$(date +%Y%m%d-%H%M).dump "$PRODUCTION_DB_URL"
```

`pg_dump` reads the password from the address; if you prefer, export `PGPASSWORD` and remove it from the
address. Verify: `pg_restore --list <file> | head` prints a table of contents. Keep the file outside the
repository and encrypted at rest (FileVault).

## 3. Migrations

```
supabase link --project-ref "$PRODUCTION_PROJECT_REF"
supabase db push --dry-run
supabase db push
```

If the direct database host does not answer (IPv6 only), skip `link` and give the pooler address instead:
`supabase db push --db-url "$PRODUCTION_DB_URL"`.

`db push` applies the migrations only. Seeds never run on production (the seeds are `supabase/seeds/`, loaded
by `db reset` on local stacks and staging; `db push` does not read them). Read the dry run: it lists every
file under `supabase/migrations/` and nothing else.

- **Do not commit `supabase/.remote-applied` yet.** Writing that marker changes how
  `scripts/check-migrations.sh` treats every later migration (band numbers are refused afterwards).
- Later applies use `supabase db push --include-all`, after a rehearsal on a restored production dump
  (restore the latest dump into a scratch database, apply the new migrations there, run the pgTAP and shape
  checks, then apply to production). Per DECISIONS 2026-12-23 "Production goes live after M2d": no marker yet, later applies use --include-all after a rehearsal.

Verify:

```
supabase migration list --linked
```

Every local version has a remote version. Then repeat step 1:

```
scripts/production-gate.sh --before-apply
```

Expected: every line PASS. The database now holds the three placeholder chapters (`066000`, `066998`, `066999`)
and nothing else. Check with `psql "$PRODUCTION_DB_URL" -c "select count(*) from public.members"`: `0`.

## 4. Sign-in settings (Dashboard, Authentication)

`scripts/staging-auth-config.mjs` refuses to touch any project but staging, on purpose. Set these in the
dashboard, one by one, then verify each. The values come from `supabase/config.jsonc` and that script.

| Setting | Value | Where | API field |
|---|---|---|---|
| Site URL | the first production origin, https, for example `https://my.demolay.bg` (to be confirmed) | URL Configuration | `site_url` |
| Redirect URLs | the same origins as `APP_ORIGINS`, comma separated, https only, no wildcard | URL Configuration | `uri_allow_list` |
| Allow new users to sign up | off (members join through the `signup` function) | Sign In / Providers | `disable_signup` = true |
| Confirm email | on | Sign In / Providers, Email | `mailer_autoconfirm` = false |
| Secure email change (confirm on both addresses) | on | Sign In / Providers, Email | `mailer_secure_email_change_enabled` = true |
| Require current password to change it | on | Sign In / Providers, Email | `security_update_password_require_reauthentication` = true |
| Minimum password length | 10 | Sign In / Providers, Email | `password_min_length` = 10 |
| Email OTP length and expiry | 6 digits, 3600 s | Sign In / Providers, Email | `mailer_otp_length`, `mailer_otp_exp` |
| Confirm phone | on | Sign In / Providers, Phone | `sms_autoconfirm` = false |
| SMS OTP expiry | 1800 s | Sign In / Providers, Phone | `sms_otp_exp` |
| Anonymous sign-ins, manual linking | off | Sign In / Providers | |
| Multi-factor: TOTP (authenticator app), enrol and verify | on | Sign In / Providers, Multi-Factor | `mfa_totp_enroll_enabled`, `mfa_totp_verify_enabled` = true |
| JWT expiry | 900 s | JWT Keys / Settings | `jwt_exp` |
| Refresh token rotation | on, reuse interval 10 s | Sessions | `refresh_token_rotation_enabled`, `security_refresh_token_reuse_interval` |
| Rate limit, emails and SMS | 30 an hour each | Rate Limits | `rate_limit_email_sent`, `rate_limit_sms_sent` |
| Hook: Customize Access Token | on, type Postgres function `public.custom_access_token_hook` | Auth Hooks | `hook_custom_access_token_enabled`, `hook_custom_access_token_uri` = `pg-functions://postgres/public/custom_access_token_hook` |
| Hook: Send Email | on, type HTTPS, `https://<ref>.supabase.co/functions/v1/send-email`; generate the secret here | Auth Hooks | `hook_send_email_enabled`, `hook_send_email_uri` |
| Hook: Send SMS | on, type HTTPS, `https://<ref>.supabase.co/functions/v1/send-sms`; generate the secret here | Auth Hooks | `hook_send_sms_enabled`, `hook_send_sms_uri` |

Mail: every auth email (sign-in code, recovery, invitation, email change) goes through the Send Email hook
into the `send-email` function, which sends it over the DeMolay Gmail account (`EMAIL_PROVIDER=gmail`, step 5).
The SMTP page of the dashboard stays empty. If the hook is off, GoTrue falls back to its own limited mailer;
that is wrong for production.

The two hook pages show a secret in the form `v1,whsec_...` once. Copy each one into the password manager;
step 5 sets them as `SEND_EMAIL_HOOK_SECRET` and `SEND_SMS_HOOK_SECRET`.

Verify with a read-only call of the Management API (the token comes from the shell, never from a command
line; it needs `SUPABASE_ACCESS_TOKEN` exported):

```
printf 'Authorization: Bearer %s\n' "$SUPABASE_ACCESS_TOKEN" |
  curl -sS -H @- "https://api.supabase.com/v1/projects/$PRODUCTION_PROJECT_REF/config/auth" |
  node -e 'let t="";process.stdin.on("data",c=>t+=c).on("end",()=>{const a=JSON.parse(t);
    for (const k of ["site_url","uri_allow_list","disable_signup","jwt_exp","password_min_length","mailer_autoconfirm",
      "mailer_secure_email_change_enabled","security_update_password_require_reauthentication","sms_autoconfirm",
      "mailer_otp_length","mailer_otp_exp","sms_otp_exp","rate_limit_email_sent","rate_limit_sms_sent",
      "hook_custom_access_token_enabled","hook_custom_access_token_uri","hook_send_email_enabled","hook_send_email_uri",
      "hook_send_sms_enabled","hook_send_sms_uri"]) console.log(k, JSON.stringify(a[k]))})'
```

Compare each line with the table. The call prints no secret. A field the API names differently is a note for
the maintainers, not a reason to guess.

## 5. Function secrets

Set them from a file outside the repository, so no value reaches the shell history:

```
umask 077
$EDITOR ~/Documents/demolay-backups/production.secrets.env      # NAME=value lines, see the list
supabase secrets set --env-file ~/Documents/demolay-backups/production.secrets.env --project-ref "$PRODUCTION_PROJECT_REF"
```

Then delete the file or keep it only in the password manager. Names, with no values here:

| Name | Value | Source |
|---|---|---|
| `DM_ENV` | `production` (anything else is treated as production, but set it) | fixed |
| `EMAIL_PROVIDER` | `gmail` | fixed |
| `GMAIL_USER` | the DeMolay Gmail address | owner |
| `GMAIL_APP_PASSWORD` | a Google app password, without spaces | owner, from the Google account |
| `EMAIL_FROM_NAME` | `My DeMolay Bulgaria` | owner |
| `EMAIL_FROM` | the display sender; the From address is always `GMAIL_USER` | owner |
| `SMS_PROVIDER` | **`none` at launch** (email code only, DECISIONS 2026-12-23: no SMS provider exists, no text is ever sent). `twilio` once SMS is turned on (see "Turning SMS on later") | fixed at launch |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | leave unset while `SMS_PROVIDER=none`; Twilio's credentials once the provider and its data processing agreement exist | owner, later |
| `APP_ORIGINS` | the production origins, https, comma separated; the first is the base of every email link | owner |
| `CLIENT_IP_HEADER` | `cf-connecting-ip` | fixed |
| `CODE_HMAC_PEPPER`, `CRON_SECRET`, `SCHEDULER_KEY` | each `openssl rand -hex 32` | you, once |
| `SEND_EMAIL_HOOK_SECRET`, `SEND_SMS_HOOK_SECRET` | the `v1,whsec_...` values of step 4 | dashboard |
| `ALERT_EMAIL_TO`, `AUDIT_CHECKPOINT_EMAIL_TO` | the mailboxes that read job alerts and audit checkpoints | owner |
| `EMAIL_DAILY_MAX`, `EMAIL_SYSTEM_RESERVE` | **`300` and `100`** in production (the Gmail account's daily limit decides `EMAIL_DAILY_MAX`; the reserve is what recovery, invitations and alerts can always use). Anonymous sign-up may use at most `EMAIL_SIGNUP_DAILY_MAX` (default 60) a day, and never more than `EMAIL_DAILY_MAX - EMAIL_SYSTEM_RESERVE` (200 here), so a flood of sign-ups cannot stop a password recovery | owner |
| `EMAIL_SIGNUP_DAILY_MAX`, `SIGNUP_IP_DAILY_MAX` | optional; defaults 60 sign-up emails a day for everybody and 20 sign-up starts a day per client address | owner |
| `TURNSTILE_SECRET_KEY` | the Turnstile secret key ("Turnstile", below). With it set every sign-up start and resend is verified with Cloudflare | owner, from Cloudflare |
| `TURNSTILE_DISABLED` | leave unset. `true` only as the explicit choice to run production **without** the human check while no key exists; ignored once `TURNSTILE_SECRET_KEY` is set. Without a secret and without this, production refuses to start a sign-up (fail closed) | owner |
| `SMS_ENABLED`, `SMS_DAILY_MAX_SIGNUP`, `SMS_DAILY_MAX_ACCOUNT`, `SMS_IP_DAILY_MAX`, `SMS_PER_NUMBER_PER_HOUR`, `SMS_ALERT_PERCENT`, `SMS_CODE_MINUTES`, `OUTBOX_BATCH` | optional; the defaults are in `supabase/functions/_shared/core/config.ts` | owner |
| `DM_VERSION` | optional; `health` shows it | the deploy |

Never set on production: `SINK_VIEW_TOKEN`, `STAGING_MAIL_ALLOWLIST`. Production refuses a sink and `health`
answers 503. The platform sets `SUPABASE_URL`, `SUPABASE_DB_URL` and the API keys itself. Keep `SCHEDULER_KEY`
equal to what step 7 uses; the cron jobs never hold `CRON_SECRET`.

Verify: `supabase secrets list --project-ref "$PRODUCTION_PROJECT_REF"` lists every name above that you set
(it shows names and digests, never values). A missing name is a failed step.

## 6. Edge functions

Deploy every function except `dev-sink`, with the platform JWT check off (each function verifies its caller in code):

```
supabase functions deploy signup resource-download invitation-email claim-send avatar-resize \
  send-email send-sms send-outbox scheduled health --no-verify-jwt --use-api \
  --import-map supabase/functions/deno.json --project-ref "$PRODUCTION_PROJECT_REF"
```

`--use-api` bundles on the Supabase servers: a local Docker bundle of `signup` is about 35 MB and the platform
refuses it (status 413). `--import-map` is required with `--use-api`: without it the server bundler cannot
resolve the bare imports (`zod`, `@supabase/supabase-js`) and refuses the bundle. Then call
`curl -sS "https://$PRODUCTION_PROJECT_REF.supabase.co/functions/v1/health"`: expected `{"ok":true}`. Verify: `supabase functions list --project-ref
"$PRODUCTION_PROJECT_REF"` shows ten functions, all ACTIVE, and no `dev-sink`.

## 7. Schedules

Enable the extensions `pg_cron`, `pg_net` and `supabase_vault` (Dashboard, Database, Extensions; `supabase_vault`
is usually on already). The same from the shell:

```
psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 \
  -c "create extension if not exists pg_cron with schema pg_catalog" \
  -c "create extension if not exists pg_net with schema extensions"
```

Then:

```
export SCHEDULE_PROJECT_URL="https://$PRODUCTION_PROJECT_REF.supabase.co"
export SCHEDULE_DB_URL="$PRODUCTION_DB_URL"
read -rs SCHEDULER_KEY && export SCHEDULER_KEY     # paste the SCHEDULER_KEY of step 5
scripts/apply-schedules.sh --dry-run
scripts/apply-schedules.sh
unset SCHEDULER_KEY
```

Verify: `psql "$PRODUCTION_DB_URL" -c "select jobname, schedule, active from cron.job order by jobname"` lists ten
active jobs: `dm-audit-checkpoint`, `dm-auth-orphans`, `dm-digest-daily`, `dm-digest-daily-retry`,
`dm-digest-weekly`, `dm-digest-weekly-retry`, `dm-outbox`, `dm-purge`, `dm-senior-transition`,
`dm-sweep-storage` (`supabase/ops/README.md` has the times). A paused project runs no cron.

## 8. The first system administrator

Nothing on production can create the first administrator, so a service-role function does it, once
(`public.service_bootstrap_first_admin`, migration `20260101930400`). It refuses (PT409) as soon as any
system administrator exists.

The administrator's sign-in account is created **without a password**: the script calls the admin API
`createUser` with a confirmed email and no password. The person then opens the sign-in page, chooses
"Forgot password" and sets their own password through the recovery email. No password, link or code passes
through the script, the shell or the logs. (If the person already has an account, for example from an invitation, the
script finds it by email and does not create one.)

Secret handling: the service-role (secret) key comes from Dashboard, Settings, API Keys. Type it into your own shell only.

```
export SUPABASE_URL="https://$PRODUCTION_PROJECT_REF.supabase.co"
read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY

# dry run: checks the arguments, contacts nothing
node scripts/production-bootstrap/index.ts admin --email <their email> --first-name <name> --last-name <name> --create-user

# apply
node scripts/production-bootstrap/index.ts admin --email <their email> --first-name <name> --last-name <name> \
  --create-user --apply --confirm-project "$PRODUCTION_PROJECT_REF"
```

The script prints the masked email and the user id. Note the user id: step 11 needs it.

Verify:

```
psql "$PRODUCTION_DB_URL" -c "select count(*) from public.role_assignments where role='sysadmin' and ended_at is null"
```

Expected `1`. The audit log holds two rows for it, `member.admin_bootstrapped` and `role.assigned` (one row
per guarded table type, which the database requires). Then the person sets a password ("Forgot password"),
signs in and sees the administration area. Check that the email arrives from the DeMolay Gmail account; if it
does not, the problem is step 4 (Send Email hook) or step 5 (Gmail secrets), not this step.

Run it a second time only to prove the lock: it must abort with "A system administrator already exists".

## 9. The five real chapters

The migration maps the registry codes of the five chapters only if the chapters exist, and they do not.
`chapters` creates them through the same validation and writer as the administration screen (audited
`chapter.created`) and maps their registry codes (audited `chapter.code_mapped`). It is idempotent by slug.

Prepare the private file outside the repository. Start from the example and put the real meeting
schedule, venue and address in it; the example holds fictional text only:

```
cp scripts/production-bootstrap/chapters.example.json ~/Documents/demolay-import/chapters.json
$EDITOR ~/Documents/demolay-import/chapters.json
node scripts/production-bootstrap/index.ts chapters --file ~/Documents/demolay-import/chapters.json
node scripts/production-bootstrap/index.ts chapters --file ~/Documents/demolay-import/chapters.json \
  --actor-email <the administrator's email> --apply --confirm-project "$PRODUCTION_PROJECT_REF"
```

The dry run checks every entry (the slug must be one of the five, with its own code: `sveta-sofia` 066033,
`sv-anastasia` 066036, `kapitan-petko-voyvoda` 066037, `tsarevgrad-tarnov` 066038, `sv-arhangel-mihail`
066039). The apply refuses a file inside the repository.

Verify:

```
psql "$PRODUCTION_DB_URL" -c "select (select count(*) from public.chapters where kind='chapter') as real_chapters, (select count(*) from public.registry_chapter_codes) as codes"
```

Expected `5` and `8` (five real codes and the three placeholders). Running the command again reports five
chapters unchanged.

## 10. People import

Follow `scripts/people-import/README.md`. In short:

```
node scripts/people-import/index.ts --csv ~/Documents/demolay-import/escribe.csv \
  --ledger ~/Documents/demolay-import/ledger-dm26.csv --overrides ~/Documents/demolay-import/overrides.json \
  --report-dir ~/Documents/demolay-import/report
```

Read the report with the owner. Apply only when the owner says yes to the counts in the report:

```
node scripts/people-import/index.ts ...same arguments... --apply --actor-email <the administrator's email> --confirm-production
```

The script asks you to type the project reference. It creates no account and sends no email. Verify that the
applied counts equal the report, and `psql "$PRODUCTION_DB_URL" -c "select count(*) from public.person_records"`
equals the number of people in the report. The administrator's own member row is not a person record; the
import does not touch it.

## 11. Events import

```
node scripts/events-import/index.ts --csv ~/Documents/demolay-import/events.csv --photos-dir ~/Documents/demolay-import/photos
node scripts/events-import/index.ts --csv ... --photos-dir ... --apply --actor-email <the administrator's email> \
  --organizer-user-id <the user id of step 8> --confirm-project "$PRODUCTION_PROJECT_REF"
```

Dry run first, fix every listed problem, then apply with the owner's yes. The chapter codes of step 9 must exist.

## 12. The full production gate

```
export PRODUCTION_PROJECT_URL="https://$PRODUCTION_PROJECT_REF.supabase.co"
read -rs CRON_SECRET && export CRON_SECRET          # the CRON_SECRET of step 5
scripts/production-gate.sh
unset CRON_SECRET
```

On day one two checks fail, and that is expected: **audit checkpoint in the last 26 hours** and **every job
ran in the last 26 hours**. Both need the scheduler to have run: the audit checkpoint runs at 02:30 UTC, and
the five jobs the gate counts (`purge`, `sweep-storage`, `audit-checkpoint`, `auth-orphans`, `senior-transition`)
run between 01:10 and 03:55 UTC. Run the gate again the next morning, after 04:00 UTC; both checks must then
PASS. Every other line, including "health ok with real providers", must PASS on day one. That health check
needs the Gmail secrets (step 5). At launch the SMS provider is `none`, which the check accepts **only while the
database switch is off** (the line "phone verification switch" shows it); with the switch on it needs `twilio`.

## Email code only, and turning SMS on later

At launch the project has no SMS provider. Members confirm their identity (sign-up, claiming a pre-loaded record,
an invitation sign-up) with the **email code only**, and the phone number they give is saved **without a code and
marked unverified**. A phone change on the profile is saved at once, also unverified. The officers' verification
queue shows "Phone not verified". The SMS code is fully built and comes back by flipping the switch; it has one
source of truth per layer:

| Layer | Switch | Default |
|---|---|---|
| Database (signup, claim, profile change, queue) | row `phone_verification` in `internal.settings`; only the value `on` turns SMS on | no row = off |
| Edge functions | `SMS_PROVIDER` (`none` or `twilio`); the `signup` function asks the database, never its own flag | `none` in production |
| App (screens) | `VITE_PHONE_VERIFICATION` (`true` or `false`), a build variable of the Vercel production project | off |

So at launch: **do nothing for SMS**. Set `SMS_PROVIDER=none` in step 5, leave the three Twilio secrets unset, do
not set `VITE_PHONE_VERIFICATION`, and insert no settings row. Step 4 stays as written (the Send SMS hook and its
secret stay configured; no text is requested while the switch is off).

**A missing row means off.** Any environment that already runs with SMS on (a staging project with a provider, a
local stack the full-stack suites use) must insert the row `phone_verification = 'on'` **before or together with**
the migration `20260101930410_phone_verification_switch`; otherwise SMS turns off when it is applied. Local stacks
get it from `scripts/stack-prepare.mjs`. The production gate prints the switch as the line "phone verification
switch" (`on` or `off`), so check it after every apply.

### Turning SMS on later

1. Get the SMS provider and its data processing agreement; put `SMS_PROVIDER=twilio` and the three Twilio secrets
   into the function secrets (step 5) and redeploy `signup`, `send-sms` and `health` (step 6).
2. Set the Twilio credentials in the dashboard's Phone provider settings if Supabase asks for them for the Send SMS
   hook, and re-run the read-back of step 4.
3. Turn the database on (one statement, no migration):
   `insert into internal.settings (key, value) values ('phone_verification', 'on') on conflict (key) do update set value = excluded.value;`
4. Set `VITE_PHONE_VERIFICATION=true` in the Vercel production project and redeploy the app.
5. Run the gate (step 12): the line "phone verification switch" must say `on` and "health ok with real providers"
   needs `twilio`. Try a sign-up and a profile phone change with a real number.

Turn the database step and the app step on together: a signup started while the database says on and the app says
off would ask for a code the form does not show. Numbers saved unverified stay unverified; the member confirms
them with the next phone change. To go back, set the row's value to `off` (or delete it) and unset the app variable.

## The beta chapter questionnaire (switch)

During the beta every signed-in person who belongs to a chapter can be offered a short questionnaire about their chapter (details, events, anything missing). It is **off** after the migrations (`20260101930500` and `20260101930510`): the row `chapter_questionnaire` in `internal.settings` reads `off`, and a missing row also means off. Nobody sees the Home card and `chapter_questionnaire_save` refuses answers until it is on.

Turn it on (SQL editor, one statement; no migration needed):

```sql
insert into internal.settings (key, value) values ('chapter_questionnaire', 'on') on conflict (key) do update set value = excluded.value;
```

Turn it off again with the same statement and `'off'`. The system administrator can also use the switch on Administration > Chapter questionnaire (the audited function `chapter_questionnaire_set_enabled`), which writes the same row.

The administrator reads every answer there, compares them with the chapter as it is, copies a chosen value through the audited chapter update ("Apply") and marks the chapter reviewed. Proposed events are created by hand in the event editor. Answers hold free text from members: the audit log records only which questions were answered, never the text.

## Turnstile (the human check of sign-up)

Cloudflare Turnstile keeps automatic sign-ups out. It is free and needs a Cloudflare account, not a Cloudflare
website. The owner does this once:

1. Cloudflare dashboard, Turnstile, Add widget. Name: `My DeMolay Bulgaria`. Hostnames: the production address
   (for example `my.demolay.bg`) and, if you want to test it there, `localhost`. Widget mode: Managed.
2. Copy the **site key** (public) and the **secret key** into the password manager.
3. Secret key to the functions: add `TURNSTILE_SECRET_KEY=<secret key>` to the secrets file of step 5 and run
   `supabase secrets set --env-file ... --project-ref "$PRODUCTION_PROJECT_REF"` again. No redeploy is needed.
4. Site key to the app: in the Vercel production project add the variable `VITE_TURNSTILE_SITE_KEY=<site key>`
   and redeploy (the site key is public by design; it is the only Turnstile value in the browser).
5. Verify: open the sign-up page in a private window. The "Security check" box appears above "Create account";
   the button works once it is solved. `curl -sS -X POST "https://$PRODUCTION_PROJECT_REF.supabase.co/functions/v1/signup" -H 'content-type: application/json' -d '{"action":"resend","signupId":"00000000-0000-4000-8000-000000000000"}'`
   answers 403 `humanCheckFailed` (no token), not 200.

Order matters: the secret without the site key locks every visitor out of sign-up (they cannot get a token);
the site key without the secret is harmless (the token is ignored). So set the **site key first**, redeploy, then
the secret. To launch before the keys exist, set `TURNSTILE_DISABLED=true` and remove it when the keys are in.
Without a key and without that switch, production answers 503 to a sign-up start on purpose. Local stacks and
staging skip the check when no secret is set. The Content Security Policy already allows
`challenges.cloudflare.com` (`apps/member/vercel.json`).

## Two-step sign-in (authenticator app)

Required (DECISIONS 2026-12-23, "Security hardening after the audit") for the system administrator, every
national role except the general advisor (executive director, national representative, national MC, secretary,
coordinator, treasurer) and anyone who holds `person.read`, `system.manage` or `integration.manage`. It is on
in the database only when the switch row exists, so the migration cannot lock anybody out by itself.

Turning it on:

1. Step 4: MFA TOTP enrolment and verification on (`mfa_totp_enroll_enabled`, `mfa_totp_verify_enabled`).
2. Deploy the app that has the enrolment screen (it ships with the same release as the migration).
3. Each person in the groups above signs in and scans the QR code with an authenticator app (or types the
   key shown under it), then types the first code. Until the switch is on they can skip nothing; they are simply
   not yet required. Do the owner's own account first.
4. When every one of them has enrolled, turn enforcement on:

   ```
   psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 -c \
     "insert into internal.settings (key, value) values ('mfa_enforcement', 'on') on conflict (key) do update set value = excluded.value"
   ```

   From then on a required user whose session has not passed the code step has only the rights of a plain
   member of their type, whatever role they hold (the database decides, not the screen). To switch off in an
   emergency: the same statement with `'off'`.

### Recovery

- **Someone else lost their phone.** A system administrator (signed in with the code step) opens the person in
  the member list and resets their two-step sign-in; the call is `public.mfa_reset(user_id, reason)`, writes
  the audit entry `mfa.reset` with the reason, removes every factor and ends the person's sessions. The person
  signs in again and enrols a new device. The administrator cannot reset their own factors.
- **The owner (or the only administrator) lost their phone.** Nobody can sign in with the code step, so use the
  database as its owner. Find the account, then remove the factors and the sessions:

  ```
  psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 <<'SQL'
  begin;
  -- check this is the right person before going on
  select u.id, m.display_name_en, m.status from auth.users u join public.members m on m.user_id = u.id
    where lower(u.email) = lower('<the email>');
  delete from auth.mfa_factors where user_id = '<user id>';
  select internal.revoke_sessions('<user id>');
  commit;
  SQL
  ```

  Replace `<the email>` and `<user id>`, and run only after you checked the person by another channel (a call).
  The next sign-in goes to the enrolment screen. This path leaves no audit entry, so write down who asked, when and why. With a second
  enrolled administrator use the app's reset instead; it is audited.

- **Recovery by design:** keep at least two enrolled system administrators, so one lost phone never needs the
  database.

## Rotating secrets

Rotate on a schedule (once a year) and at once when a value was seen by someone who should not have it (a
screenshot, a chat, a laptop that was lost). Generate with `openssl rand -hex 32`, write it to the password
manager first, then set it. `supabase secrets list` shows digests, never values, so compare digests to confirm.
Secrets take effect on the next call of a function; no redeploy.

| Secret                                           | How to rotate                                                                                                                                                         | What it affects                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CRON_SECRET`                                    | `supabase secrets set CRON_SECRET=<new> --project-ref "$PRODUCTION_PROJECT_REF"`                                                                                      | Only the manual calls of the operator (the production gate, step 12). The cron jobs never hold it. Nothing else changes                                                                                                                                                                                                                                                                                                                                             |
| `SCHEDULER_KEY`                                  | Set the new value as a function secret, then run `scripts/apply-schedules.sh` with the same new value (step 7), which writes it into the vault and the ten jobs       | Between the two steps the scheduled jobs answer 401 and the outbox waits; the next run after step 2 takes up the backlog. Do both within a few minutes                                                                                                                                                                                                                                                                                                              |
| `SEND_EMAIL_HOOK_SECRET`, `SEND_SMS_HOOK_SECRET` | Dashboard, Authentication, Hooks: generate a new secret on the hook, copy it, `supabase secrets set` it at once                                                       | Until both sides agree every sign-in email (code, recovery, invitation) fails with a clear error; the person tries again. Do it when few people are signing in                                                                                                                                                                                                                                                                                                      |
| `CODE_HMAC_PEPPER`                               | `supabase secrets set CODE_HMAC_PEPPER=<new> ...` when nobody is signing up                                                                                           | Every code and counter hash made with the old value stops matching: a sign-up that is in progress (30 minutes) must be started again, invitation and claim codes not yet used are refused and must be re-sent, and the daily counters (limits per address, email and SMS budgets) start from zero for the day. It protects nothing stored forever, so there is no data to re-encrypt. Never lose it without replacing it: a missing pepper makes sign-up answer 503 |
| `GMAIL_APP_PASSWORD`                             | Google account, Security, App passwords: create a new one, set it with `supabase secrets set`, then delete the old app password in Google                             | Mail fails between the delete and the set, so set the new one first. If the account's password or two-step settings changed, all app passwords are revoked and this is the fix                                                                                                                                                                                                                                                                                      |
| `TURNSTILE_SECRET_KEY`                           | Cloudflare, Turnstile, the widget, Rotate secret key (the old one can stay valid for a short grace period: use it); `supabase secrets set TURNSTILE_SECRET_KEY=<new>` | While the old secret is refused a sign-up start answers 503 notConfigured. The site key does not change                                                                                                                                                                                                                                                                                                                                                             |
| Supabase publishable and secret API keys         | Dashboard, Project Settings, API Keys                                                                                                                                 | Not covered here: the publishable key is in the app build (redeploy), the secret key is only the platform's                                                                                                                                                                                                                                                                                                                                                         |

After any rotation run `scripts/production-gate.sh --after-apply` (or step 12's gate) and check that a sign-in
email and a sign-up reach their inbox.

## If something fails

| What you see | What to do |
|---|---|
| `db push` fails halfway | do not edit an applied migration; send the error to the maintainers. `supabase migration list --linked` shows which files were applied. The step-2 dump is the baseline |
| Hook or secret wrong, no email arrives | fix step 4 or 5, then ask the person to use "Forgot password" again |
| `admin` aborts with "No account matches" | run it again with `--create-user`, or ask the person to sign in once |
| `admin` aborts with "already exists" | an administrator exists; stop and find out who. Do not remove roles by hand |
| `chapters` aborts on the file | the message names the entry and field, never the value; fix the file and run the dry run again |
| An apply aborts with a database code | send the code; nothing is retried automatically. `admin`, `chapters` and the imports are safe to run again |

## Not covered here

The Vercel production project (variables and branch, `docs/STAGING.md` step 4 and 6 for the shape; production
builds from `main`), the production domain and its DNS, and backups on the paid plan. Add them when the
owner has decided.

## Decisions pending

- Whether `supabase/.remote-applied` is committed after the first apply, and the `--include-all` rule with its
  rehearsal on a restored dump: per DECISIONS 2026-12-23 "Production goes live after M2d".
- The SMS provider for production, and the day SMS is turned on ("Turning SMS on later"). Until then members
  confirm with the email code only (DECISIONS 2026-12-23).
