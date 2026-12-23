#!/usr/bin/env node
// The staging counterpart of stack-prepare.mjs (docs/STAGING.md): after `db reset` every persona gets a
// random password, kept in .env.staging.local (never printed) and reused at the next rebuild.
//   node scripts/staging-personas.mjs [--rotate]
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { NORMALISE_TOKENS_SQL } from './lib/stack.mjs';
import {
  PERSONAS_FILE,
  ROOT,
  StagingError,
  assertStagingProject,
  consoleIo,
  loadStagingEnv,
  projectKeys,
  runAsScript,
  runSql,
  writeEnvValues,
  writePrivate,
} from './lib/staging.mjs';

export function personaKeys(root = ROOT) {
  const file = join(root, 'supabase/fixtures/personas.json');
  return JSON.parse(readFileSync(file, 'utf8')).personas.map((p) => p.key);
}

/** md5('dm:' || key)::uuid, the id the seeds give every persona. */
export function personaId(key) {
  const h = createHash('md5').update(`dm:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function readPasswords(values) {
  if (!values.PERSONA_PASSWORDS) return {};
  try {
    return JSON.parse(values.PERSONA_PASSWORDS);
  } catch {
    throw new StagingError('PERSONA_PASSWORDS is not valid JSON.');
  }
}

/** In a workflow nobody could read a new password, so every persona must already have one. */
export function assertPasswordsAvailable(values, env, keys) {
  if (!env.CI) return;
  const known = readPasswords(values);
  const missing = keys.filter((key) => !known[key]?.password);
  if (missing.length > 0) {
    throw new StagingError(
      `PERSONA_PASSWORDS has no password for ${missing.join(', ')}. In a workflow they cannot be generated; run scripts/staging.sh apply on your machine first and copy the value.`,
    );
  }
}

export function writePersonasFile(root, passwords) {
  const file = join(root, PERSONAS_FILE);
  writePrivate(file, `${JSON.stringify(passwords, null, 2)}\n`);
  return file;
}

function adminClient(values, ref, service, send) {
  async function call(method, id, body) {
    const response = await (send ?? fetch)(`https://${ref}.supabase.co/auth/v1/admin/users/${id}`, {
      method,
      headers: {
        apikey: service,
        Authorization: `Bearer ${service}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, user: response.ok ? await response.json() : null };
  }
  return {
    getUser: (id) => call('GET', id),
    setPassword: (id, password) => call('PUT', id, { password }),
  };
}

export async function main(argv, deps = {}) {
  const { root = ROOT, env = process.env, io = consoleIo } = deps;
  const rotate = argv.includes('--rotate');
  const unknown = argv.filter((a) => a !== '--rotate');
  if (unknown.length > 0) throw new StagingError('usage: staging-personas.mjs [--rotate]');

  const values = loadStagingEnv({ root, env });
  const ref = assertStagingProject(values, { root });
  const keys = personaKeys(root);
  assertPasswordsAvailable(values, env, keys);
  if (env.CI && rotate) {
    throw new StagingError('--rotate cannot be used in a workflow: nobody could read the result.');
  }

  // GoTrue answers 500 for seeded users until the token columns are blank, so this comes first.
  await (deps.sql ?? ((text) => runSql(values, ref, text, { root })))(NORMALISE_TOKENS_SQL);

  let admin = deps.admin;
  if (!admin) {
    const { service } = await projectKeys(values, ref, { fetch: deps.fetch });
    admin = adminClient(values, ref, service, deps.fetch);
  }

  const known = readPasswords(values);
  const passwords = {};
  let generated = 0;
  for (const key of keys) {
    const { user } = await admin.getUser(personaId(key));
    if (!user?.email) throw new StagingError(`Persona ${key} has no account (run apply again).`);
    let password = rotate ? undefined : known[key]?.password;
    if (!password) {
      password = randomBytes(24).toString('base64url');
      generated += 1;
    }
    passwords[key] = { email: user.email, password };
  }

  // Saved before they are set, so an interrupted run loses no password.
  if (!env.CI) writeEnvValues({ PERSONA_PASSWORDS: JSON.stringify(passwords) }, { root });
  writePersonasFile(root, passwords);

  for (const key of keys) {
    const { status } = await admin.setPassword(personaId(key), passwords[key].password);
    if (status !== 200)
      throw new StagingError(`Setting the password of ${key} failed (${status}).`);
  }
  io.out(
    `staging-personas: ${keys.length} personas have a random password (${generated} new), kept in .env.staging.local.`,
  );
  return 0;
}

runAsScript(import.meta.url, main);
