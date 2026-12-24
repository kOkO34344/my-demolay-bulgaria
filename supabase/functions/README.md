# Edge functions

## Layout

| Path | What it holds |
|---|---|
| `_shared/core/` | Pure TypeScript: configuration, errors, hashes, webhooks, rendering, logging, CORS, providers. |
| `_shared/deno/` | Everything that needs Deno, an `npm:` client or the network: the request frame, the database clients, the Postgres sink. |
| `_shared/templates/` | The system messages in Bulgarian and English (`system.{bg,en}.json`). |
| `<name>/` | One function. `index.ts` only starts the server; the logic is in files that tests can import. |

**Core is pure.** A file in `_shared/core` uses no `Deno.*` and imports only other core files, the
templates and `zod`. Relative imports carry the `.ts` extension. So the same file is tested by Vitest
in the `supabase` workspace and runs unchanged in the edge runtime.

## Run and test

```sh
npm run functions:ci                     # deno check, deno lint, deno test
npm test -w @demolay-bg/supabase         # Vitest: the core, the contracts, the scripts

export DM_SLOT=9 DM_STACK=full           # a local stack that serves the functions
scripts/db-slot.sh up && scripts/db-slot.sh reset && npm run stack:prepare
npm run functions:sync                   # after editing a function
npm run functions:logs
scripts/db-slot.sh down
```

Core tests are `*.test.ts` (never use `Deno`). Deno tests are `*.deno.test.ts` and use
`jsr:@std/assert`. No test reaches the network or needs an account.

## Providers and sinks

`EMAIL_PROVIDER` and `SMS_PROVIDER` choose `sink` or a real provider (`resend`, `twilio`). A sink
stores the message in `tests.sink_messages`, which exists only where seeds run; `dev-sink` shows it:

```sh
curl -H "x-dm-sink-token: $SINK_VIEW_TOKEN" -H "apikey: $ANON_KEY" \
  "$API_URL/functions/v1/dev-sink?to=someone@example.org&limit=5"
```

Production refuses a sink, a sink token and a staging allow list, and `health` answers 503. In
staging a real provider reaches only the recipients in `STAGING_MAIL_ALLOWLIST`; all other messages
go to the sink.

## Secrets and settings

Local values are fake and live in `.env.example`. Real values are Supabase function secrets, set by
the owner (`docs/STAGING.md`), never committed.

| Name | Set by | Lives in |
|---|---|---|
| `DM_ENV`, `EMAIL_PROVIDER`, `SMS_PROVIDER`, `EMAIL_FROM`, `APP_ORIGINS`, `CLIENT_IP_HEADER` | owner | function secrets |
| Budgets (`EMAIL_DAILY_MAX`, `SMS_*`, `OUTBOX_BATCH`) | owner, optional | function secrets |
| `ALERT_EMAIL_TO`, `AUDIT_CHECKPOINT_EMAIL_TO`, `STAGING_MAIL_ALLOWLIST` | owner | function secrets |
| `CODE_HMAC_PEPPER`, `CRON_SECRET`, `SCHEDULER_KEY` | owner, random | function secrets (`SCHEDULER_KEY` also Vault) |
| `SINK_VIEW_TOKEN` | owner, random, never production | function secrets |
| `SEND_EMAIL_HOOK_SECRET`, `SEND_SMS_HOOK_SECRET` | owner, from the dashboard | function secrets and Auth hooks |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` (`EMAIL_PROVIDER=gmail`; `EMAIL_FROM_NAME` is optional) | owner, from the Foundation's Gmail account | function secrets |
| `RESEND_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | owner, when the account exists | function secrets |
| `PAYMENTS_PROVIDER` (`disabled` default, `sink`, `stripe`), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | owner, when the Foundation's Stripe account exists | function secrets (see Card payments) |
| `DM_VERSION` | optional, the deploy | function secrets; `health` shows it (`dev` when unset) |
| `SUPABASE_URL`, `SUPABASE_DB_URL`, API keys, `SUPABASE_JWKS` | platform | set automatically |

`EMAIL_DAILY_MAX` is one total for every email; the outbox may use at most
`EMAIL_DAILY_MAX - EMAIL_SYSTEM_RESERVE` of it.

## Email over Gmail

Until the Foundation has its own domain, every email is sent from its Gmail account
(`EMAIL_PROVIDER=gmail`). Supabase Edge Functions block outbound ports 25 and 587, so the provider
speaks SMTPS on port 465 (`smtp.gmail.com`, implicit TLS); there is no other option here.

- `GMAIL_USER` is the login and the only sender: the From address is always this account, and
  `EMAIL_FROM` is used for its display name only (or set `EMAIL_FROM_NAME`).
- `GMAIL_APP_PASSWORD` is a Google app password (the account needs 2-step verification). Google shows
  it in groups of four; the spaces are removed for you.
- In staging, `STAGING_MAIL_ALLOWLIST` works exactly as with any real provider.
- The provider never logs an address, subject, body or link. Failures are recorded as codes in the
  outbox row: `smtp_auth_failed` (the app password is wrong or revoked, fix it, the log also shows
  `email_provider_auth_failed`), `smtp_4xx`, `timeout` and `network` (retried), `smtp_quota` (Gmail's
  daily limit), `smtp_rcpt_rejected` and `smtp_message_rejected` (permanent for that message).
- When the sending side fails (no connection, password, daily limit), the outbox stops and keeps every
  waiting row without spending one of its five attempts. It tries again after 5 minutes, or after an
  hour for a rejected password or the daily limit. The log shows `email_provider_unavailable`.

Set the secrets from your own shell, never from a file that is kept (the values stay in your
terminal's variables; type them at the prompts):

```sh
read -rs "GMAIL_USER?Gmail address: "; echo
read -rs "GMAIL_APP_PASSWORD?App password: "; echo
supabase secrets set --project-ref <project-ref> \
  EMAIL_PROVIDER=gmail \
  EMAIL_FROM_NAME="My DeMolay Bulgaria" \
  GMAIL_USER="$GMAIL_USER" \
  GMAIL_APP_PASSWORD="$GMAIL_APP_PASSWORD"
unset GMAIL_USER GMAIL_APP_PASSWORD
```

(`read -s` with the `"name?prompt"` form is zsh; in bash use `read -rsp "App password: " GMAIL_APP_PASSWORD`.)

**Daily limit.** A consumer Gmail account sends about 500 recipients a day. `EMAIL_DAILY_MAX` is the
daily total for all email and `EMAIL_SYSTEM_RESERVE` the part kept for sign-in codes and hooks
(the outbox gets the difference). Recommended with Gmail: `EMAIL_DAILY_MAX=400` and
`EMAIL_SYSTEM_RESERVE=100`, which leaves room under Google's limit. Set them with
`supabase secrets set EMAIL_DAILY_MAX=400 EMAIL_SYSTEM_RESERVE=100`. The defaults (90 and 40) are
safe without any change.

### Supabase Auth email over Gmail

Sign-in and confirmation emails sent by Auth itself (not by these functions) need their own SMTP
setting. In the dashboard: Authentication → SMTP Settings → enable custom SMTP, then host
`smtp.gmail.com`, port `465`, username the Gmail address, password the app password, sender email
the same Gmail address and sender name `My DeMolay Bulgaria`. This is a dashboard setting; no
command or file here changes it. Where the project routes Auth mail through the `send-email` hook,
that hook already uses this provider and the dashboard SMTP is not used.

## Using the shared code

- A handler is `handle({ name, methods, origins, schema }, fn)` from `_shared/deno/serve.ts`. Throw
  `EdgeError(key, status)`; a PostgREST error may be thrown as it is.
- A webhook gets `rawBody` (give no `schema`) and checks it with `verifyWebhook`.
- Person-level RPCs use `userClient(req)`, never the service key.
- Every new error key goes into `_shared/core/edgeKeys.ts` and both `edgeErrors` bundles.

## Card payments (M2f.5)

`payment-checkout` and `payment-webhook` put Stripe's hosted Checkout behind a provider interface
(`_shared/core/providers/payments.ts`, Stripe in `stripe.ts`, over REST with no SDK). Payments are
**disabled** until the owner sets them up; while disabled, `payment-checkout` answers 409
`dues.errors.providerDisabled` and `payment-webhook` acknowledges and ignores every call.

- The app prepares the payment with `dues_checkout_prepare` (the amount is computed in SQL) and sends
  only `{sessionId}` to `payment-checkout`, which reads the session back with the caller's token
  (`dues_checkout_session`), creates the hosted page and attaches Stripe's session id. No amount is
  ever taken from the client, and no card data reaches us.
- `payment-webhook` checks `Stripe-Signature` (HMAC-SHA256 of `<t>.<raw body>` with the endpoint's
  `whsec_…` secret, constant-time, five minutes' tolerance) before reading the body, and passes
  `checkout.session.completed` (when paid), `checkout.session.async_payment_succeeded`,
  `checkout.session.expired` and `charge.refunded` to `service_dues_provider_event`, which is
  idempotent on the event id and rejects an amount or currency that differs from the session's.
- `sink` (local stacks and tests, refused in production) returns the app's own return page and
  accepts Stripe-shaped events signed with `STRIPE_WEBHOOK_SECRET`; `sinkCheckoutEvent` and
  `signStripePayload` build one. A live key (`sk_live_…`) is refused outside production.

**Owner steps to go live** (not done by any milestone): create the Stripe account; on staging set
`PAYMENTS_PROVIDER=stripe`, a **test** `STRIPE_SECRET_KEY` and the `STRIPE_WEBHOOK_SECRET` of a
webhook endpoint pointing at `<project>/functions/v1/payment-webhook` with the four events above;
set the database flag `internal.settings (key, value) = ('payments_provider', 'ready')`, which shows
the card button; make one test payment; then repeat with live keys in production.
