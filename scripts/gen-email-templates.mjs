#!/usr/bin/env node
// Copies the notification titles and bodies of the app's i18n fragments into the templates of the
// send-outbox function, so an email and the in-app notification never word the same thing twice.
// The labels of the codes that SQL puts into params (role, scope, permission) come from the app's
// i18n files too, keyed as `labelKeys` in apps/member/src/i18n/labels.ts does.
//   node scripts/gen-email-templates.mjs           writes supabase/functions/_shared/templates/{notifications,labels}.{en,bg}.json
//   node scripts/gen-email-templates.mjs --check   fails with a diff when they are out of date
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as prettier from 'prettier';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FRAGMENTS = ['dbCore', 'messages', 'comms', 'admin', 'helpdeskDb', 'peopleDb', 'dues'];
export const LANGUAGES = ['en', 'bg'];
export const FRAGMENTS_DIR = path.join(ROOT, 'apps/member/src/i18n/fragments');
export const I18N_DIR = path.join(ROOT, 'apps/member/src/i18n');
export const AUTHZ_FILE = path.join(ROOT, 'supabase/generated/authz.json');
export const TEMPLATES_DIR = path.join(ROOT, 'supabase/functions/_shared/templates');

/** `{ '<fragment>.notifications.<name>': { title, body } }` for one language. */
export function collect(language, fragmentsDir = FRAGMENTS_DIR) {
  const templates = {};
  for (const fragment of FRAGMENTS) {
    const file = path.join(fragmentsDir, `${fragment}.${language}.json`);
    const tree = JSON.parse(readFileSync(file, 'utf8'))[fragment]?.notifications ?? {};
    for (const [name, fields] of Object.entries(tree)) {
      templates[`${fragment}.notifications.${name}`] = fields;
    }
  }
  return templates;
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function merge(target, source) {
  const out = { ...target };
  for (const [key, value] of Object.entries(source)) {
    out[key] = typeof value === 'object' && out[key] ? merge(out[key], value) : value;
  }
  return out;
}

/** The central file with every fragment merged over it, as the app does at startup. */
function appTree(language, i18nDir, fragmentsDir) {
  return readdirSync(fragmentsDir)
    .filter((name) => name.endsWith(`.${language}.json`))
    .sort()
    .reduce(
      (tree, name) => merge(tree, readJson(path.join(fragmentsDir, name))),
      readJson(path.join(i18nDir, `${language}.json`)),
    );
}

/** Every scope level the database can store. */
export function scopeLevels(authz) {
  const rows = [...authz.memberTypeGrants, ...authz.roleGrants];
  return [
    ...new Set([
      ...rows.map((row) => row.scopeLevel),
      ...authz.permissions.flatMap((permission) => permission.scopeLevels),
      ...authz.roles.flatMap((role) => role.allowedScopeLevels),
    ]),
  ].sort();
}

/** `{ role, scope, permission }`, each `{ code: label }`, for one language. */
export function collectLabels(language, { i18nDir = I18N_DIR, fragmentsDir = FRAGMENTS_DIR } = {}) {
  const tree = appTree(language, i18nDir, fragmentsDir);
  const label = (key) => {
    const text = key.split('.').reduce((node, part) => node?.[part], tree);
    if (typeof text !== 'string') throw new Error(`no ${language} label for ${key}`);
    return text;
  };
  const authz = readJson(AUTHZ_FILE);
  const labels = (codes, key) => Object.fromEntries(codes.map((code) => [code, label(key(code))]));
  return {
    // SQL writes '' for a member a mapping leaves without a role.
    role: {
      '': label('roleNone'),
      ...labels(
        authz.roles.map(({ code }) => code),
        (code) => `roles.${code}.name`,
      ),
    },
    scope: labels(scopeLevels(authz), (code) => `scopes.${code}.name`),
    permission: labels(
      authz.permissions.map(({ code }) => code),
      (code) => `permissions.items.${code}.label`,
    ),
  };
}

/** The first line that differs, with a little context. */
function diff(current, wanted) {
  const a = current.split('\n');
  const b = wanted.split('\n');
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  return [
    `@@ line ${start + 1}`,
    ...a.slice(start, start + 3).map((line) => `- ${line}`),
    ...b.slice(start, start + 3).map((line) => `+ ${line}`),
  ].join('\n');
}

/** Writes the templates, or with `check` returns the problems without writing anything. */
export async function generate({
  check = false,
  i18nDir = I18N_DIR,
  fragmentsDir = FRAGMENTS_DIR,
  outDir = TEMPLATES_DIR,
} = {}) {
  const problems = [];
  const options = {
    ...(await prettier.resolveConfig(path.join(TEMPLATES_DIR, 'x.json'))),
    parser: 'json',
  };
  for (const language of LANGUAGES) {
    const outputs = {
      notifications: collect(language, fragmentsDir),
      labels: collectLabels(language, { i18nDir, fragmentsDir }),
    };
    for (const [name, content] of Object.entries(outputs)) {
      const file = path.join(outDir, `${name}.${language}.json`);
      const wanted = await prettier.format(JSON.stringify(content, null, 2), options);
      if (!check) {
        writeFileSync(file, wanted);
        continue;
      }
      let current = '';
      try {
        current = readFileSync(file, 'utf8');
      } catch {
        // A missing file is out of date.
      }
      if (current !== wanted) {
        problems.push(`${path.relative(ROOT, file)} is out of date\n${diff(current, wanted)}`);
      }
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  const problems = await generate({ check });
  if (problems.length > 0) {
    console.error(problems.join('\n\n'));
    console.error('\nRun: npm run functions:gen');
    process.exit(1);
  }
  console.log(check ? 'notification templates are up to date' : 'notification templates written');
}
