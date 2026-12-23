#!/usr/bin/env bash
# Fails when a tracked file holds text that looks like a secret, or when a .env file is tracked.
# Only the local stack's public demo values are allowed, by exact value. Prints file, line and the kind
# of secret, never the value.
#   scripts/check-secrets.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

node - <<'NODE'
const { execFileSync } = require('node:child_process');
const { createHmac } = require('node:crypto');
const { readFileSync, lstatSync } = require('node:fs');
const path = require('node:path');

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
// The CLI's demo keys are signed with a public secret; they are computed here instead of written down.
const demoJwt = (role) => {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase-demo', role, exp: 1983812996 })}`;
  const secret = 'super-secret-jwt-token-with-at-least-32-characters-long';
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
};

/** Exact values only: the local stack's public defaults and the fake values of the tests. */
const ALLOWED = new Set([
  demoJwt('service_role'),
  ['sb', 'secret', 'N7UND0UgjKTVK-Uodkm0Hg', 'xvEMPvz'].join('_'),
  'postgresql://postgres:postgres@',
  'postgresql://postgres.ref:p%40ss-word@',
  ['sb', 'secret', 'ABCDEFGHijkl_01-23'].join('_'),
  ['whsec', 'bG9jYWwtb25seS1ub3QtYS1zZWNyZXQtZW1haWwtaG9vay0wMQ=='].join('_'),
  ['whsec', 'bG9jYWwtb25seS1ub3QtYS1zZWNyZXQtc21zLWhvb2stMDAwMQ=='].join('_'),
]);

const PATTERNS = [
  ['secret API key', /sb_secret_[A-Za-z0-9_-]{8,}/g],
  ['access token', /\bsbp_[0-9a-f]{40}\b/g],
  ['Resend API key', /(?<![A-Za-z0-9_])re_[A-Za-z0-9]{20,}/g],
  ['webhook secret', /whsec_[A-Za-z0-9+/=]{16,}/g],
  ['SendGrid key', /(?<![A-Za-z0-9_])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g],
  ['Twilio account SID', /(?<![A-Za-z0-9])AC[0-9a-f]{32}(?![A-Za-z0-9])/g],
  ['auth token', /AUTH_TOKEN=["']?[A-Za-z0-9]{8,}/g],
  // An app password may be written as Google shows it, in four groups of letters.
  [
    'password setting',
    /(?:GMAIL_APP_PASSWORD|SUPABASE_DB_PASSWORD)=["']?(?:[a-z]{4}(?: [a-z]{4}){3}|[^\s"'`<>$(){}]{8,})/g,
  ],
  ['private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g],
  ['database password', /postgres(?:ql)?:\/\/[^\s:/@"'`]+:(?![<[$*{])[^\s/@"'`]+@/g],
];
const JWT = /eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g;

const isServiceRole = (token) => {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).role === 'service_role';
  } catch {
    return false;
  }
};

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
let problems = 0;
const report = (where, kind) => {
  console.error(`check-secrets: ${where}: ${kind}`);
  problems += 1;
};

for (const file of files) {
  const base = path.basename(file);
  if (/^\.env($|\.)/.test(base) && !base.endsWith('.example')) report(file, 'tracked .env file');
  let text;
  try {
    if (!lstatSync(file).isFile()) continue;
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\0')) continue;
  text.split('\n').forEach((line, index) => {
    for (const [kind, regex] of PATTERNS) {
      for (const match of line.match(regex) ?? []) {
        if (!ALLOWED.has(match)) report(`${file}:${index + 1}`, kind);
      }
    }
    for (const token of line.match(JWT) ?? []) {
      if (isServiceRole(token) && !ALLOWED.has(token)) report(`${file}:${index + 1}`, 'service_role JWT');
    }
  });
}

if (problems > 0) process.exit(1);
console.log(`check-secrets: ok (${files.length} tracked files)`);
NODE
