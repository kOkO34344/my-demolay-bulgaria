import { describe, expect, it } from 'vitest';

import {
  buildLegalCatalogue,
  CONSENT_BUNDLES,
  LEGAL_LANGS,
  LEGAL_SLUGS,
  LegalContentError,
  parseFrontMatter,
} from './legalContent';
import { FIXTURE_FILES, fixtureCatalogue } from './legalFixtures.test-support';

const clone = () => ({ ...FIXTURE_FILES });
const keyOf = (name: string) => {
  const key = Object.keys(FIXTURE_FILES).find((path) => path.endsWith(`/${name}`));
  if (!key) throw new Error(`no fixture ${name}`);
  return key;
};

describe('legalContent: the fixtures', () => {
  it('holds ten files, one per document and language', () => {
    expect(Object.keys(FIXTURE_FILES)).toHaveLength(10);
    for (const slug of LEGAL_SLUGS) {
      for (const lang of LEGAL_LANGS) expect(keyOf(`${slug}.${lang}.md`)).toBeTruthy();
    }
  });

  it('builds the five documents in the fixed order with both languages', () => {
    const catalogue = fixtureCatalogue();
    expect(catalogue.documents.map((d) => d.slug)).toEqual([
      'privacy',
      'terms',
      'youth',
      'photo',
      'parent',
    ]);
    const privacy = catalogue.document('privacy');
    expect(privacy.languages.en.title).toBe('Fixture privacy notice');
    expect(privacy.languages.bg.title).toBe('Тестова политика за поверителност');
    expect(privacy.version).toBe('2027-01');
    expect(privacy.effective).toBe('2027-01-15');
    // One version for the launch, like the rows of the migration: they must agree.
    expect(new Set(fixtureCatalogue().documents.map((d) => d.version))).toEqual(
      new Set(['2027-01']),
    );
    expect(privacy.kind).toBe('privacy');
    expect(catalogue.document('youth').kind).toBe('terms');
  });

  it('returns the body without the front matter', () => {
    const body = fixtureCatalogue().text('terms', 'en');
    expect(body.startsWith('The Bulgarian text is binding.')).toBe(true);
    expect(body).not.toContain('version:');
  });

  it('declares the three consent bundles', () => {
    expect(CONSENT_BUNDLES).toEqual({
      privacy: ['privacy'],
      terms: ['terms', 'youth', 'parent'],
      photo: ['photo'],
    });
  });

  it('takes the latest version of a bundle as the consent version', () => {
    const catalogue = fixtureCatalogue();
    expect(catalogue.consentVersionOf('privacy')).toBe('2027-01');
    expect(catalogue.consentVersionOf('photo')).toBe('2027-01');
    expect(catalogue.consentVersionOf('terms')).toBe('2027-01');
    for (const kind of Object.keys(CONSENT_BUNDLES) as (keyof typeof CONSENT_BUNDLES)[]) {
      const latest = CONSENT_BUNDLES[kind]
        .map((slug) => catalogue.document(slug).version)
        .sort()
        .at(-1);
      expect(catalogue.consentVersionOf(kind)).toBe(latest);
    }
  });

  it('takes the latest version in the bundle when the documents differ', () => {
    const files = clone();
    const bump = (name: string, version: string, effective: string) => {
      const key = keyOf(name);
      files[key] = (files[key] as string)
        .replace('version: 2027-01', `version: ${version}`)
        .replace('effective: 2027-01-15', `effective: ${effective}`);
    };
    // terms 2027-01, youth 2027-03, parent 2027-02
    for (const lang of ['bg', 'en']) {
      bump(`youth.${lang}.md`, '2027-03', '2027-03-01');
      bump(`parent.${lang}.md`, '2027-02', '2027-02-01');
    }
    const catalogue = buildLegalCatalogue(files);
    expect(catalogue.consentVersionOf('terms')).toBe('2027-03');
    expect(catalogue.consentVersionOf('privacy')).toBe('2027-01');
  });

  it('has the same version in both languages of every document', () => {
    for (const document of fixtureCatalogue().documents) {
      expect(document.languages.bg.version).toBe(document.languages.en.version);
      expect(document.languages.bg.effective).toBe(document.languages.en.effective);
    }
  });
});

describe('legalContent: strictness', () => {
  it('throws when a file is missing', () => {
    const files = clone();
    delete files[keyOf('youth.bg.md')];
    expect(() => buildLegalCatalogue(files)).toThrow(/youth\.bg\.md: the file is missing/);
  });

  it('throws when the two languages carry different versions', () => {
    const files = clone();
    const key = keyOf('photo.en.md');
    files[key] = (files[key] as string).replace('version: 2027-01', 'version: 2027-02');
    expect(() => buildLegalCatalogue(files)).toThrow(
      /photo: the two languages carry different versions/,
    );
  });

  it('throws when the two languages come into force on different dates', () => {
    const files = clone();
    const key = keyOf('photo.en.md');
    files[key] = (files[key] as string).replace('effective: 2027-01-15', 'effective: 2027-01-16');
    expect(() => buildLegalCatalogue(files)).toThrow(/different dates/);
  });

  it('throws on a file name that is not a legal document', () => {
    expect(() => buildLegalCatalogue({ ...clone(), '/x/other.en.md': '---\n---\n' })).toThrow(
      LegalContentError,
    );
  });

  it.each([
    ['no front matter', 'just text'],
    ['an unclosed front matter', '---\ntitle: A\nversion: 2027-01'],
    ['a missing key', '---\ntitle: A\nversion: 2027-01\neffective: 2027-01-01\n---\nx'],
    [
      'a malformed line',
      '---\ntitle A\nversion: 2027-01\neffective: 2027-01-01\nstatus: final\n---\nx',
    ],
    [
      'a bad version',
      '---\ntitle: A\nversion: 2027-13\neffective: 2027-01-01\nstatus: final\n---\nx',
    ],
    ['a bad date', '---\ntitle: A\nversion: 2027-01\neffective: 2027-02-30\nstatus: final\n---\nx'],
    [
      'an empty value',
      '---\ntitle:\nversion: 2027-01\neffective: 2027-01-01\nstatus: final\n---\nx',
    ],
    [
      'a repeated key',
      '---\ntitle: A\ntitle: B\nversion: 2027-01\neffective: 2027-01-01\nstatus: final\n---\nx',
    ],
  ])('rejects %s', (_name, raw) => {
    expect(() => parseFrontMatter(raw, 'x.md')).toThrow(LegalContentError);
  });

  it('accepts quotes, a byte-order mark and Windows line endings', () => {
    const parsed = parseFrontMatter(
      '\uFEFF---\r\ntitle: "Quoted: title"\r\nversion: 2027-01\r\neffective: 2027-01-01\r\nstatus: final\r\n---\r\nBody',
      'x.md',
    );
    expect(parsed.title).toBe('Quoted: title');
    expect(parsed.body).toBe('Body');
  });
});
