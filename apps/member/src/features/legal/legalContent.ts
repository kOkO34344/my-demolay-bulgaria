/**
 * The legal texts: versioned Markdown files in `src/content/legal/<slug>.<lang>.md` (M2i decision C1).
 *
 * `buildLegalCatalogue` is pure and strict: a missing file or language, a malformed front matter or
 * a differing version between the two languages of a document throws a `LegalContentError`.
 * `getLegalCatalogue()` builds it once from the real files (loaded with `import.meta.glob`, never
 * from the test fixtures) and caches it only on success, so a failed load can be retried.
 *
 * Front matter (first lines, `---` fenced, `key: value`, no YAML library): `title`, `version`
 * (YYYY-MM), `effective` (an ISO date), `status` (`final` for the release; `check:legal` enforces it).
 * The Bulgarian text is binding.
 */
import type { Locale } from '@/i18n/config';

export const LEGAL_SLUGS = ['privacy', 'terms', 'youth', 'photo', 'parent'] as const;
export type LegalSlug = (typeof LEGAL_SLUGS)[number];

export const LEGAL_LANGS = ['bg', 'en'] as const satisfies readonly Locale[];

export type ConsentBundleKind = 'privacy' | 'terms' | 'photo';

/** The three consent kinds and the documents each one covers. */
export const CONSENT_BUNDLES: Record<ConsentBundleKind, readonly LegalSlug[]> = {
  privacy: ['privacy'],
  terms: ['terms', 'youth', 'parent'],
  photo: ['photo'],
};

export function isLegalSlug(value: unknown): value is LegalSlug {
  return typeof value === 'string' && (LEGAL_SLUGS as readonly string[]).includes(value);
}

export function bundleOf(slug: LegalSlug): ConsentBundleKind {
  for (const kind of Object.keys(CONSENT_BUNDLES) as ConsentBundleKind[]) {
    if (CONSENT_BUNDLES[kind].includes(slug)) return kind;
  }
  throw new LegalContentError(`${slug}: not in a consent bundle`);
}

export class LegalContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LegalContentError';
  }
}

export interface LegalFrontMatter {
  title: string;
  version: string;
  effective: string;
  status: string;
}

export interface LegalDocumentText extends LegalFrontMatter {
  body: string;
}

export interface LegalDocument {
  slug: LegalSlug;
  kind: ConsentBundleKind;
  /** The version both languages carry. */
  version: string;
  /** The date both languages come into force. */
  effective: string;
  languages: Record<Locale, LegalDocumentText>;
}

export interface LegalCatalogue {
  /** The five documents in the fixed order of `LEGAL_SLUGS`. */
  documents: readonly LegalDocument[];
  document: (slug: LegalSlug) => LegalDocument;
  /** The Markdown body (front matter removed) of one document in one language. */
  text: (slug: LegalSlug, lang: Locale) => string;
  /** The latest `version` in the bundle: what a person has to have accepted. */
  consentVersionOf: (kind: ConsentBundleKind) => string;
}

const VERSION = /^\d{4}-(0[1-9]|1[0-2])$/;

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Splits a file into its front matter and body. Throws on anything malformed. */
export function parseFrontMatter(raw: string, file: string): LegalDocumentText {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  if (lines[0]?.trim() !== '---') throw new LegalContentError(`${file}: front matter is missing`);
  const end = lines.indexOf('---', 1);
  if (end === -1) throw new LegalContentError(`${file}: front matter is not closed`);

  const values = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    if (line.trim() === '') continue;
    const match = /^([a-z]+):[ \t]*(.*)$/.exec(line);
    if (!match) throw new LegalContentError(`${file}: malformed front matter line`);
    const key = match[1] as string;
    if (values.has(key))
      throw new LegalContentError(`${file}: duplicate front matter key "${key}"`);
    values.set(key, (match[2] as string).trim().replace(/^(["'])(.*)\1$/, '$2'));
  }
  for (const key of ['title', 'version', 'effective', 'status']) {
    if (!values.get(key)) throw new LegalContentError(`${file}: front matter lacks "${key}"`);
  }
  const version = values.get('version') as string;
  const effective = values.get('effective') as string;
  if (!VERSION.test(version)) throw new LegalContentError(`${file}: version is not YYYY-MM`);
  if (!isIsoDate(effective)) throw new LegalContentError(`${file}: effective is not an ISO date`);
  return {
    title: values.get('title') as string,
    version,
    effective,
    status: values.get('status') as string,
    body: lines
      .slice(end + 1)
      .join('\n')
      .replace(/^\n+/, ''),
  };
}

const FILE_NAME = /(?:^|\/)(privacy|terms|youth|photo|parent)\.(bg|en)\.md$/;

/** Builds the catalogue from raw files keyed by path. */
export function buildLegalCatalogue(files: Record<string, string>): LegalCatalogue {
  const parsed = new Map<string, LegalDocumentText>();
  for (const [path, raw] of Object.entries(files)) {
    const name = FILE_NAME.exec(path);
    if (!name) throw new LegalContentError(`${path}: not a legal document file name`);
    const key = `${name[1] as string}.${name[2] as string}`;
    if (parsed.has(key)) throw new LegalContentError(`${key}: found twice`);
    parsed.set(key, parseFrontMatter(raw, `${key}.md`));
  }

  const documents = LEGAL_SLUGS.map((slug): LegalDocument => {
    const languages = {} as Record<Locale, LegalDocumentText>;
    for (const lang of LEGAL_LANGS) {
      const entry = parsed.get(`${slug}.${lang}`);
      if (!entry) throw new LegalContentError(`${slug}.${lang}.md: the file is missing`);
      languages[lang] = entry;
    }
    if (languages.bg.version !== languages.en.version) {
      throw new LegalContentError(`${slug}: the two languages carry different versions`);
    }
    if (languages.bg.effective !== languages.en.effective) {
      throw new LegalContentError(`${slug}: the two languages come into force on different dates`);
    }
    return {
      slug,
      kind: bundleOf(slug),
      version: languages.bg.version,
      effective: languages.bg.effective,
      languages,
    };
  });

  const bySlug = new Map(documents.map((entry) => [entry.slug, entry]));
  const document = (slug: LegalSlug): LegalDocument => {
    const found = bySlug.get(slug);
    if (!found) throw new LegalContentError(`${slug}: unknown document`);
    return found;
  };
  return {
    documents,
    document,
    text: (slug, lang) => document(slug).languages[lang].body,
    consentVersionOf: (kind) =>
      CONSENT_BUNDLES[kind]
        .map((slug) => document(slug).version)
        .reduce((latest, version) => (version > latest ? version : latest)),
  };
}

let cached: LegalCatalogue | null = null;

/** The catalogue of the real files. Throws `LegalContentError` when they are incomplete. */
export function getLegalCatalogue(): LegalCatalogue {
  if (cached) return cached;
  // Only the ten real files (`<slug>.<lang>.md`): not README.md and not the fixtures folder.
  const files = import.meta.glob<string>(
    ['../../content/legal/*.bg.md', '../../content/legal/*.en.md'],
    {
      query: '?raw',
      import: 'default',
      eager: true,
    },
  );
  cached = buildLegalCatalogue(files);
  return cached;
}

export function legalDocuments(): readonly LegalDocument[] {
  return getLegalCatalogue().documents;
}

export function legalText(slug: LegalSlug, lang: Locale): string {
  return getLegalCatalogue().text(slug, lang);
}

export function consentVersionOf(kind: ConsentBundleKind): string {
  return getLegalCatalogue().consentVersionOf(kind);
}
