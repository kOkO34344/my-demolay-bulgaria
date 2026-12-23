import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkLegal, LEGAL_DIR, SOURCE_DIR } from '../../../../../scripts/check-legal-content.mjs';

const FIXTURES = path.join(LEGAL_DIR, '__fixtures__');
const SCRIPT = path.join(import.meta.dirname, '../../../../../scripts/check-legal-content.mjs');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'legal-check-'));
  cpSync(FIXTURES, dir, { recursive: true });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const edit = (name: string, change: (text: string) => string) => {
  const file = path.join(dir, name);
  writeFileSync(file, change(readFileSync(file, 'utf8')));
};
const rules = () => checkLegal({ dir }).map((p) => `${p.file}:${p.rule}`);

describe('check-legal-content', () => {
  it('is green on the fixtures', () => {
    expect(checkLegal({ dir })).toEqual([]);
  });

  it('is green on the fixtures with the test sources scanned for fixture imports', () => {
    // No production module may reference the fixtures folder (they stay out of the bundle).
    expect(checkLegal({ dir: FIXTURES, sourceDir: SOURCE_DIR })).toEqual([]);
  });

  it('fails on a fixture with a leftover {EIK}', () => {
    edit('privacy.en.md', (text) => `${text}\nRegistered under {EIK}.\n`);
    expect(rules()).toEqual(['privacy.en.md:single-brace-token']);
  });

  it('allows only the two double-brace contact tokens', () => {
    edit('privacy.en.md', (text) => `${text}\n{{youth_contact}} and {{privacy_contact}}\n`);
    expect(rules()).toEqual([]);
    edit('privacy.en.md', (text) => `${text}\n{{other_contact}}\n`);
    expect(rules()).toEqual(['privacy.en.md:single-brace-token']);
  });

  it('fails when a file is missing', () => {
    rmSync(path.join(dir, 'photo.bg.md'));
    expect(rules()).toEqual(['photo.bg.md:missing-file']);
  });

  it('fails on a file that belongs to no document', () => {
    writeFileSync(path.join(dir, 'extra.en.md'), 'x');
    expect(rules()).toEqual(['extra.en.md:unknown-file']);
  });

  it('fails on incomplete front matter', () => {
    edit('terms.bg.md', (text) => text.replace(/^title:.*\n/m, ''));
    edit('terms.en.md', (text) => text.replace('effective: 2027-01-15', 'effective: soon'));
    edit('photo.en.md', (text) => text.replace(/^---\n/, ''));
    expect(rules().sort()).toEqual([
      'photo.en.md:front-matter',
      'terms.bg.md:front-matter',
      'terms.en.md:front-matter',
    ]);
  });

  it('fails when the status is not final', () => {
    edit('terms.en.md', (text) => text.replace('status: final', 'status: draft'));
    expect(rules()).toEqual(['terms.en.md:status-not-final']);
  });

  it('fails when the two languages carry different versions', () => {
    edit('parent.en.md', (text) => text.replace('version: 2027-01', 'version: 2027-04'));
    expect(rules()).toEqual(['parent.*.md:version-mismatch']);
  });

  it.each([
    '[ЗА ЮРИСТ: проверка]',
    'FOR COUNSEL',
    'ПРОЕКТ',
    'DRAFT',
    '[UNVERIFIED]',
    '[ДАТА]',
    'TODO',
  ])('fails on the marker %s', (marker) => {
    edit('photo.en.md', (text) => `${text}\n${marker}\n`);
    expect(rules()).toContain('photo.en.md:placeholder-marker');
  });

  it('fails on raw HTML tags', () => {
    edit('photo.en.md', (text) => `${text}\n<b>bold</b>\n`);
    edit('photo.bg.md', (text) => `${text}\n<script>x</script>\n`);
    expect(rules().sort()).toEqual(['photo.bg.md:raw-html', 'photo.en.md:raw-html']);
  });

  it.each(['+359 88 123 4567', '00359 2 123 4567', '088 812 3456', '+44 20 7946 0958'])(
    'fails on the phone number %s',
    (number) => {
      edit('photo.en.md', (text) => `${text}\nCall ${number} now.\n`);
      expect(rules()).toEqual(['photo.en.md:phone-number']);
    },
  );

  it('does not take dates, versions or a registration number for a phone number', () => {
    edit(
      'photo.en.md',
      (text) => `${text}\nIn force from 2027-01-15, version 2027-01, number 175331234.\n`,
    );
    expect(rules()).toEqual([]);
  });

  it('fails on an e-mail address, unless it is on the allowed list', () => {
    edit('photo.en.md', (text) => `${text}\nWrite to jane.doe@example.org.\n`);
    expect(rules()).toEqual(['photo.en.md:personal-email']);
    expect(checkLegal({ dir, allowed: ['Jane.Doe@example.org'] })).toEqual([]);
    writeFileSync(
      path.join(dir, 'allowed-contacts.txt'),
      '# the organisation\njane.doe@example.org\n',
    );
    expect(rules()).toEqual([]);
  });

  it('prints file names and rule names, never a matching line', () => {
    edit('photo.en.md', (text) => `${text}\nSECRET-LINE jane.doe@example.org {EIK}\n`);
    const run = spawnSync('node', [SCRIPT, '--dir', dir.replace(/__fixtures__$/, '')], {
      encoding: 'utf8',
    });
    // `--dir` takes the legal folder and reads its files (here the copy of the fixtures).
    const output = `${run.stdout}${run.stderr}`;
    expect(run.status).toBe(1);
    expect(output).toContain('photo.en.md: personal-email');
    expect(output).toContain('photo.en.md: single-brace-token');
    expect(output).not.toContain('SECRET-LINE');
    expect(output).not.toContain('jane.doe');
  });

  it('checks the contact variables with --env semantics', () => {
    const good = {
      VITE_LEGAL_PRIVACY_CONTACT: 'privacy@foundation.example.org',
      VITE_LEGAL_YOUTH_CONTACT: 'youth@foundation.example.org',
    };
    expect(checkLegal({ dir, env: good })).toEqual([]);
    expect(checkLegal({ dir, env: {} }).map((p) => p.rule)).toEqual([
      'env-contact-missing',
      'env-contact-missing',
    ]);
    expect(
      checkLegal({
        dir,
        env: {
          VITE_LEGAL_PRIVACY_CONTACT: 'privacy@example.invalid',
          VITE_LEGAL_YOUTH_CONTACT: 'youth@example.invalid',
        },
      }).map((p) => p.rule),
    ).toEqual(['env-contact-example', 'env-contact-example']);
    expect(
      checkLegal({ dir, env: { ...good, VITE_LEGAL_YOUTH_CONTACT: 'not an address' } }).map(
        (p) => p.rule,
      ),
    ).toEqual(['env-contact-malformed']);
  });

  it('flags a production module that references the fixtures', () => {
    const src = mkdtempSync(path.join(tmpdir(), 'legal-src-'));
    try {
      mkdirSync(path.join(src, 'features'));
      writeFileSync(
        path.join(src, 'features/bad.ts'),
        "import.meta.glob('../content/legal/__fixtures__/*.md');\n",
      );
      writeFileSync(
        path.join(src, 'features/ok.test.ts'),
        "import.meta.glob('../content/legal/__fixtures__/*.md');\n",
      );
      writeFileSync(
        path.join(src, 'features/x.test-support.ts'),
        "import.meta.glob('../content/legal/__fixtures__/*.md');\n",
      );
      writeFileSync(
        path.join(src, 'features/leak.tsx'),
        "import { fixtureCatalogue } from './legalFixtures.test-support';\n",
      );
      expect(checkLegal({ dir, sourceDir: src })).toEqual([
        { file: path.join('features', 'bad.ts'), rule: 'fixture-import' },
        { file: path.join('features', 'leak.tsx'), rule: 'fixture-import' },
      ]);
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });
});
