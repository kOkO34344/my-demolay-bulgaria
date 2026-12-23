/// <reference types="node" />
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The guard of M2d.0 (i) in a unit test: nothing real is committed. It scans the folders that hold
 * data in the repository (the mock seed, the import script's fixtures and the Supabase seeds) for
 * an email outside the fictional domains and a DeM ID outside the fictional range. A folder that
 * does not exist yet (the fixtures arrive with M2d.3) is skipped. A finding names the file and
 * the rule, never the value.
 */

const ROOT = path.resolve(import.meta.dirname, '../../../../..');
const FOLDERS = [
  'apps/member/src/data/mock/seed',
  'scripts/people-import/fixtures',
  'supabase/seeds',
];

const FICTIONAL_EMAIL_DOMAIN = /^(example\.test|example\.org|.+\.invalid)$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
/** A number given as the DeM ID of a person (`demId: '990001'`, `dem_id = 990001`, a `DeMolay ID` column). */
const DEM_ID_ASSIGNMENT = /(?:demId|dem_id|DeMolay ID|DeM ID)['"`]?\s*[:=,]\s*['"`]?(\d{4,})/gi;
const FICTIONAL_ID_MIN = 990001;
const FICTIONAL_ID_MAX = 990999;

function filesUnder(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).flatMap((name) => {
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) return filesUnder(full);
    return /\.(ts|tsx|json|csv|sql|txt|md)$/.test(name) && !/\.test\.tsx?$/.test(name)
      ? [full]
      : [];
  });
}

function findings(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(EMAIL)) {
    if (!FICTIONAL_EMAIL_DOMAIN.test(match[1] ?? ''))
      out.push('email outside the fictional domains');
  }
  for (const match of text.matchAll(DEM_ID_ASSIGNMENT)) {
    const id = Number(match[1]);
    if (id < FICTIONAL_ID_MIN || id > FICTIONAL_ID_MAX) out.push('DeM ID outside 990001 to 990999');
  }
  return out;
}

describe('no real data in seeds and fixtures', () => {
  it('finds nothing outside the fictional domains and the fictional DeM ID range', () => {
    const problems: string[] = [];
    for (const folder of FOLDERS) {
      for (const file of filesUnder(path.join(ROOT, folder))) {
        for (const rule of new Set(findings(readFileSync(file, 'utf8')))) {
          problems.push(`${path.relative(ROOT, file)}: ${rule}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('would catch a real-looking email and a DeM ID outside the range', () => {
    expect(findings('contact: someone@gmail.com')).toHaveLength(1);
    expect(findings("demId: '123456'")).toHaveLength(1);
    expect(findings("demId: '990001', email: 'a@example.test', b@x.invalid")).toEqual([]);
  });
});
