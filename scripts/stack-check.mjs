#!/usr/bin/env node
// Smoke check of a prepared full stack.  node scripts/stack-check.mjs <N>
// Three personas sign in and my_subject returns the right userId; the locked personas and a user without a member
// row are refused with HTTP 403 and the reason as message; a reset mail reaches the message sink; the four storage
// buckets exist and `avatars` rejects an anonymous upload.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROOT,
  StackError,
  api,
  loadCredentials,
  loadStackEnv,
  parseSlot,
  passwordSignIn,
} from './lib/stack.mjs';

const failures = [];
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main() {
  const slot = parseSlot(process.argv[2]);
  const env = loadStackEnv(slot);
  const { password } = loadCredentials();
  const personas = JSON.parse(
    readFileSync(join(ROOT, '.db-slots', String(slot), 'personas.json'), 'utf8'),
  );

  for (const key of ['u-member', 'u-advisor', 'u-admin']) {
    const persona = personas[key];
    const session = await passwordSignIn(env, persona.email, password);
    check(`${key} signs in`, session.status === 200, `HTTP ${session.status}`);
    const subject = await api(env, '/rest/v1/rpc/my_subject', {
      method: 'POST',
      token: session.json?.access_token,
      body: {},
    });
    check(
      `my_subject of ${key} returns the userId`,
      subject.status === 200 && subject.json?.userId === persona.id,
      `HTTP ${subject.status}`,
    );
  }

  const locked = {
    'x-locked-pending': 'account_pending',
    'x-locked-suspended': 'account_suspended',
    'x-locked-expelled': 'account_expelled',
  };
  for (const [key, reason] of Object.entries(locked)) {
    const result = await passwordSignIn(env, personas[key].email, password);
    check(
      `${key} is refused with ${reason}`,
      result.status === 403 && result.json?.msg === reason,
      `HTTP ${result.status} ${result.json?.msg ?? ''}`,
    );
  }

  const orphanEmail = `no-member-${Date.now()}@example.org`;
  const created = await api(env, '/auth/v1/admin/users', {
    method: 'POST',
    key: env.SUPABASE_SERVICE_ROLE_KEY,
    body: { email: orphanEmail, password, email_confirm: true },
  });
  if (created.status === 200 || created.status === 201) {
    const result = await passwordSignIn(env, orphanEmail, password);
    check(
      'a user without a member row is refused with account_missing',
      result.status === 403 && result.json?.msg === 'account_missing',
      `HTTP ${result.status} ${result.json?.msg ?? ''}`,
    );
    await api(env, `/auth/v1/admin/users/${created.json.id}`, {
      method: 'DELETE',
      key: env.SUPABASE_SERVICE_ROLE_KEY,
    });
  } else {
    check('a user without a member row can be created', false, `HTTP ${created.status}`);
  }

  // The send_email hook stores every mail in the sink; dev-sink shows it with the fake local token.
  const mailTo = personas['u-member'].email;
  const sinkToken = /^SINK_VIEW_TOKEN=(.+)$/m
    .exec(readFileSync(join(ROOT, 'supabase/functions/.env.example'), 'utf8'))?.[1]
    ?.trim();
  const sinkIds = async () => {
    const res = await fetch(
      `${env.SUPABASE_URL}/functions/v1/dev-sink?to=${encodeURIComponent(mailTo)}&limit=100`,
      { headers: { 'x-dm-sink-token': sinkToken, apikey: env.SUPABASE_ANON_KEY } },
    );
    const body = await res.json().catch(() => ({}));
    return (body.items ?? []).map((item) => item.id);
  };
  const before = new Set(await sinkIds());
  await api(env, '/auth/v1/recover', { method: 'POST', body: { email: mailTo } });
  let delivered = false;
  for (let attempt = 0; attempt < 20 && !delivered; attempt += 1) {
    delivered = (await sinkIds()).some((id) => !before.has(id));
    if (!delivered) await new Promise((r) => setTimeout(r, 500));
  }
  check('a recovery mail reaches the message sink', delivered);

  const buckets = await api(env, '/storage/v1/bucket', { key: env.SUPABASE_SERVICE_ROLE_KEY });
  const ids = Array.isArray(buckets.json) ? buckets.json.map((b) => b.id) : [];
  for (const id of ['avatars', 'post-photos', 'event-images', 'resources']) {
    check(`bucket ${id} exists`, ids.includes(id));
  }
  const upload = await fetch(`${env.SUPABASE_URL}/storage/v1/object/avatars/anonymous/check.png`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      'Content-Type': 'image/png',
    },
    body: new Uint8Array([137, 80, 78, 71]),
  });
  check(
    'avatars rejects an anonymous upload',
    upload.status === 400 || upload.status === 401 || upload.status === 403,
    `HTTP ${upload.status}`,
  );

  if (failures.length > 0) {
    console.error(`stack-check: ${failures.length} check(s) failed.`);
    process.exit(1);
  }
  console.log('stack-check: all checks passed.');
}

main().catch((error) => {
  console.error(error instanceof StackError ? error.message : error);
  process.exit(error instanceof StackError ? error.code : 1);
});
