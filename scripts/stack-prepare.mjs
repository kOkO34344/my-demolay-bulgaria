#!/usr/bin/env node
// Prepares a running full stack for the e2e harness and the integration tests.
//   node scripts/stack-prepare.mjs <N>      (npm run stack:prepare with DM_SLOT exported)
// 1. reads the API URL and keys from `db-slot.sh env` only (local hosts only, exit 2 otherwise);
// 2. normalises the NULL token columns of the seeded users (GoTrue answers 500 otherwise);
// 3. frees the test-OTP phone pool of every fixture user it owns;
// 4. gives every fixture persona the password of supabase/fixtures/e2e-credentials.json (GoTrue admin API);
// 5. writes .db-slots/<N>/stack.env and .db-slots/<N>/personas.json.
// Idempotent: run it after every `db-slot.sh reset`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROOT,
  NORMALISE_TOKENS_SQL,
  StackError,
  api,
  databaseUrl,
  loadCredentials,
  loadPersonaKeys,
  loadStackEnv,
  parseSlot,
  phoneDigits,
  psql,
  sqlList,
} from './lib/stack.mjs';

async function main() {
  const slot = parseSlot(process.argv[2]);
  const env = loadStackEnv(slot);
  const credentials = loadCredentials();
  const keys = loadPersonaKeys();
  const idExpr = `md5('dm:' || k)::uuid`;
  const keyValues = keys.map((k) => `('${k}')`).join(', ');
  const pool = Object.keys(credentials.testOtp).map(phoneDigits);

  psql(slot, NORMALISE_TOKENS_SQL);
  // The fixtures accepted the earlier legal versions (the pgTAP legal tests rely on that). The
  // browser suites walk the app as members who are up to date, so each kind a fixture account has
  // granted is accepted again at its current version; otherwise every sign-in stops at /accept-terms.
  psql(
    slot,
    // Seeding mode (test databases only, internal.is_seeding) lets these rows in without an audit entry.
    `begin;
     set local dm.seeding = 'on';
     insert into public.member_consents (user_id, kind, version, granted, accepted_at)
     select distinct mc.user_id, d.kind, d.version, true, now()
       from public.member_consents mc
       join public.consent_documents d on d.kind = mc.kind and d.is_current
      where mc.granted
        and not exists (
          select 1 from public.member_consents cur
           where cur.user_id = mc.user_id and cur.kind = d.kind and cur.version = d.version
        );
     commit;`,
  );
  // The full-stack suites walk the SMS code steps, so the local stack runs with SMS verification on
  // (the production default is off; DECISIONS 2026-12-23). The Playwright config sets the matching UI flag.
  psql(
    slot,
    `insert into internal.settings (key, value) values ('phone_verification', 'on')
     on conflict (key) do update set value = excluded.value;`,
  );
  // The local stack's functions take card payments through the sink (render-slot-config.mjs), so the payer page shows
  // the card button there; production and staging set this flag only when the owner has set up Stripe (M2f.7).
  psql(
    slot,
    `insert into internal.settings (key, value) values ('payments_provider', 'ready')
     on conflict (key) do update set value = excluded.value;`,
  );
  psql(
    slot,
    `update auth.users set
       phone = case when ltrim(phone, '+') in (${sqlList(pool)}) then null else phone end,
       phone_change = case when ltrim(phone_change, '+') in (${sqlList(pool)}) then '' else phone_change end,
       phone_change_token = case when ltrim(phone_change, '+') in (${sqlList(pool)}) then '' else phone_change_token end
     where id in (select ${idExpr} from (values ${keyValues}) as t(k))
       and (ltrim(phone, '+') in (${sqlList(pool)}) or ltrim(phone_change, '+') in (${sqlList(pool)}));`,
  );

  const rows = psql(
    slot,
    `select t.k, md5('dm:' || t.k)::uuid, coalesce(u.email, ''), coalesce(m.status, ''), coalesce(m.member_type, '')
     from (values ${keyValues}) as t(k)
     left join auth.users u on u.id = md5('dm:' || t.k)::uuid
     left join public.members m on m.user_id = u.id
     order by t.k;`,
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('|'));
  const byKey = new Map(
    rows.map(([k, id, email, status, memberType]) => [k, { id, email, status, memberType }]),
  );

  const personas = {};
  for (const key of keys) {
    const row = byKey.get(key);
    if (!row?.email)
      throw new StackError(
        `stack-prepare: persona ${key} is missing from auth.users (run scripts/db-slot.sh reset).`,
      );
    const result = await api(env, `/auth/v1/admin/users/${row.id}`, {
      method: 'PUT',
      key: env.SUPABASE_SERVICE_ROLE_KEY,
      body: { password: credentials.password },
    });
    if (result.status !== 200) {
      throw new StackError(
        `stack-prepare: setting the password of ${key} failed (HTTP ${result.status}).`,
      );
    }
    personas[key] = row;
  }

  const dir = join(ROOT, '.db-slots', String(slot));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'stack.env'),
    [
      `SUPABASE_URL=${env.SUPABASE_URL}`,
      `SUPABASE_ANON_KEY=${env.SUPABASE_ANON_KEY}`,
      `SUPABASE_SERVICE_ROLE_KEY=${env.SUPABASE_SERVICE_ROLE_KEY}`,
      `MAIL_URL=${env.MAIL_URL}`,
      `DATABASE_URL=${databaseUrl(slot)}`,
      `E2E_PORT=${5000 + slot}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  writeFileSync(join(dir, 'personas.json'), `${JSON.stringify(personas, null, 2)}\n`);
  console.log(`stack-prepare: slot ${slot} ready, ${keys.length} personas (${dir}).`);
}

main().catch((error) => {
  console.error(error instanceof StackError ? error.message : error);
  process.exit(error instanceof StackError ? error.code : 1);
});
