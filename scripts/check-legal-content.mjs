#!/usr/bin/env node
/**
 * Checks the legal texts before a release (M2i.3).
 *
 *   node scripts/check-legal-content.mjs              the ten files in apps/member/src/content/legal
 *   node scripts/check-legal-content.mjs --fixtures   the fictional fixtures in __fixtures__ instead
 *   node scripts/check-legal-content.mjs --env        also the two contact variables (production build)
 *   node scripts/check-legal-content.mjs --dir <path> another folder (tests)
 *
 * Rules (the output names only the file and the rule, never a matching line):
 *   missing-file, unknown-file, front-matter, status-not-final, version-mismatch,
 *   single-brace-token, placeholder-marker, raw-html, phone-number, personal-email,
 *   fixture-import, env-contact-missing, env-contact-malformed, env-contact-example.
 *
 * Phone numbers and e-mail addresses are allowed only when listed (one per line, `#` comments) in
 * `allowed-contacts.txt` next to the texts: the organisation's own public contact list.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SLUGS = ['privacy', 'terms', 'youth', 'photo', 'parent'];
export const LANGS = ['bg', 'en'];

const REQUIRED_KEYS = ['title', 'version', 'effective', 'status'];
const PLACEHOLDER_MARKERS = [
  '[ЗА ЮРИСТ',
  'FOR COUNSEL',
  'ПРОЕКТ',
  'DRAFT',
  '[UNVERIFIED]',
  '[ДАТА]',
  'TODO',
];
const CONTACT_TOKENS = /\{\{(?:privacy|youth)_contact\}\}/g;
const FILE_NAME = /^(privacy|terms|youth|photo|parent)\.(bg|en)\.md$/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const ADDRESS =
  /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
export const LEGAL_DIR = path.join(repoRoot, 'apps/member/src/content/legal');
export const SOURCE_DIR = path.join(repoRoot, 'apps/member/src');

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** `{ values, bodyStart }` or null when the front matter is missing, unclosed or malformed. */
function frontMatter(text) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end === -1) return null;
  const values = new Map();
  for (const line of lines.slice(1, end)) {
    if (line.trim() === '') continue;
    const match = /^([a-z]+):[ \t]*(.*)$/.exec(line);
    if (!match || values.has(match[1])) return null;
    values.set(match[1], match[2].trim().replace(/^(["'])(.*)\1$/, '$2'));
  }
  return values;
}

function normaliseContact(value) {
  return value.toLowerCase().replace(/[^a-z0-9@.+_%-]/g, '');
}

function readAllowed(dir) {
  const file = path.join(dir, 'allowed-contacts.txt');
  if (!existsSync(file)) return new Set();
  return new Set(
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.replace(/#.*/, '').trim())
      .filter(Boolean)
      .map(normaliseContact),
  );
}

function phoneNumbers(text) {
  // Dates and versions (2027-01-15, 2027-01) are not phone numbers.
  const cleaned = text.replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, ' ');
  const found = [];
  // An international number: +359 …, 00359 …
  for (const match of cleaned.matchAll(/(?:\+|\b00)\d[\d\s().-]{6,}\d/g)) found.push(match[0]);
  // A national number: 0 followed by an area or mobile prefix and six or seven more digits.
  for (const match of cleaned.matchAll(/\b0[1-9]\d{1,2}[\s./-]?\d{3}[\s.-]?\d{3,4}\b/g)) {
    found.push(match[0]);
  }
  return found;
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/**
 * @param {{ dir?: string, env?: Record<string, string | undefined> | null, sourceDir?: string | null,
 *   allowed?: string[] }} options
 *   `env`: pass an object to check the contact variables; null (default) skips that check.
 *   `sourceDir`: a folder whose non-test sources must not import the fixtures; null skips.
 * @returns {{ file: string, rule: string }[]}
 */
export function checkLegal({ dir = LEGAL_DIR, env = null, sourceDir = null, allowed = [] } = {}) {
  const problems = [];
  const add = (file, rule) => problems.push({ file, rule });
  const allowedContacts = new Set([...readAllowed(dir), ...allowed.map(normaliseContact)]);

  const present = existsSync(dir) ? readdirSync(dir) : [];
  for (const name of present) {
    if (name === 'README.md' || name === 'allowed-contacts.txt') continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) continue;
    if (name.endsWith('.md') && !FILE_NAME.test(name)) add(name, 'unknown-file');
  }

  const versions = new Map();
  for (const slug of SLUGS) {
    for (const lang of LANGS) {
      const name = `${slug}.${lang}.md`;
      const file = path.join(dir, name);
      if (!existsSync(file)) {
        add(name, 'missing-file');
        continue;
      }
      const text = readFileSync(file, 'utf8');

      const values = frontMatter(text);
      const complete =
        values !== null &&
        REQUIRED_KEYS.every((key) => values.get(key)) &&
        /^\d{4}-(0[1-9]|1[0-2])$/.test(values.get('version')) &&
        isIsoDate(values.get('effective'));
      if (!complete) add(name, 'front-matter');
      else {
        if (values.get('status') !== 'final') add(name, 'status-not-final');
        versions.set(`${slug}.${lang}`, `${values.get('version')}|${values.get('effective')}`);
      }

      const withoutTokens = text.replace(CONTACT_TOKENS, '');
      if (/[{}]/.test(withoutTokens)) add(name, 'single-brace-token');
      if (PLACEHOLDER_MARKERS.some((marker) => text.includes(marker))) {
        add(name, 'placeholder-marker');
      }
      if (/<\/?[A-Za-z][^>]*>|<!--/.test(text)) add(name, 'raw-html');
      if (phoneNumbers(text).some((number) => !allowedContacts.has(normaliseContact(number)))) {
        add(name, 'phone-number');
      }
      if (
        (text.match(EMAIL) ?? []).some((email) => !allowedContacts.has(normaliseContact(email)))
      ) {
        add(name, 'personal-email');
      }
    }
  }
  for (const slug of SLUGS) {
    const bg = versions.get(`${slug}.bg`);
    const en = versions.get(`${slug}.en`);
    if (bg !== undefined && en !== undefined && bg !== en) add(`${slug}.*.md`, 'version-mismatch');
  }

  if (sourceDir && existsSync(sourceDir)) {
    for (const file of walk(sourceDir)) {
      if (!/\.(ts|tsx)$/.test(file) || /\.(test|test-support)\.tsx?$/.test(file)) continue;
      const source = readFileSync(file, 'utf8');
      // The folder itself, or the test-only module that loads it (an import of that module from
      // production code would pull the fixtures into the bundle).
      if (source.includes('__fixtures__') || /\.test-support['"]/.test(source)) {
        add(path.relative(sourceDir, file), 'fixture-import');
      }
    }
  }

  if (env) {
    for (const variable of ['VITE_LEGAL_PRIVACY_CONTACT', 'VITE_LEGAL_YOUTH_CONTACT']) {
      const value = (env[variable] ?? '').trim();
      if (value === '') add(variable, 'env-contact-missing');
      else if (!ADDRESS.test(value)) add(variable, 'env-contact-malformed');
      else if (/@example\.invalid$/i.test(value) || /^(privacy|youth)@example\./i.test(value)) {
        add(variable, 'env-contact-example');
      }
    }
  }
  return problems;
}

function main(argv) {
  const flags = new Set(argv);
  const dirIndex = argv.indexOf('--dir');
  const base = dirIndex !== -1 ? path.resolve(argv[dirIndex + 1] ?? '.') : LEGAL_DIR;
  const fixtures = flags.has('--fixtures');
  const dir = fixtures ? path.join(base, '__fixtures__') : base;
  const problems = checkLegal({
    dir,
    env: flags.has('--env') ? process.env : null,
    sourceDir: dirIndex === -1 ? SOURCE_DIR : null,
  });
  if (problems.length > 0) {
    for (const { file, rule } of problems) console.error(`check:legal: ${file}: ${rule}`);
    process.exit(1);
  }
  console.log(
    `check:legal: ok (${fixtures ? 'fixtures' : 'texts'}${flags.has('--env') ? ', env' : ''})`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
