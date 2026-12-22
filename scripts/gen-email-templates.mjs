#!/usr/bin/env node
// Copies the notification titles and bodies of the app's i18n fragments into the templates of the
// send-outbox function, so an email and the in-app notification never word the same thing twice.
//   node scripts/gen-email-templates.mjs           writes supabase/functions/_shared/templates/notifications.{en,bg}.json
//   node scripts/gen-email-templates.mjs --check   fails with a diff when they are out of date
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as prettier from 'prettier';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FRAGMENTS = ['dbCore', 'messages', 'comms', 'admin', 'helpdeskDb', 'peopleDb'];
export const LANGUAGES = ['en', 'bg'];
export const FRAGMENTS_DIR = path.join(ROOT, 'apps/member/src/i18n/fragments');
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
  fragmentsDir = FRAGMENTS_DIR,
  outDir = TEMPLATES_DIR,
} = {}) {
  const problems = [];
  for (const language of LANGUAGES) {
    const file = path.join(outDir, `notifications.${language}.json`);
    const wanted = await prettier.format(JSON.stringify(collect(language, fragmentsDir), null, 2), {
      ...(await prettier.resolveConfig(path.join(TEMPLATES_DIR, 'x.json'))),
      parser: 'json',
    });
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
