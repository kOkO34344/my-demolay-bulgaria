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
| `RESEND_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | owner, when the account exists | function secrets |
| `DM_VERSION` | optional, the deploy | function secrets; `health` shows it (`dev` when unset) |
| `SUPABASE_URL`, `SUPABASE_DB_URL`, API keys, `SUPABASE_JWKS` | platform | set automatically |

`EMAIL_DAILY_MAX` is one total for every email; the outbox may use at most
`EMAIL_DAILY_MAX - EMAIL_SYSTEM_RESERVE` of it.

## Using the shared code

- A handler is `handle({ name, methods, origins, schema }, fn)` from `_shared/deno/serve.ts`. Throw
  `EdgeError(key, status)`; a PostgREST error may be thrown as it is.
- A webhook gets `rawBody` (give no `schema`) and checks it with `verifyWebhook`.
- Person-level RPCs use `userClient(req)`, never the service key.
- Every new error key goes into `_shared/core/edgeKeys.ts` and both `edgeErrors` bundles.
