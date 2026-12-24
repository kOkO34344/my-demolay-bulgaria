/**
 * The fictional test texts (`src/content/legal/__fixtures__`), for tests only.
 *
 * Only `*.test.ts(x)` files import this module. No production module may reference the fixtures
 * folder: `npm run check:legal` fails on that, and the fixtures never reach the bundle.
 */
import { buildLegalCatalogue, type LegalCatalogue } from './legalContent';
import type { LegalContacts } from './legalContact';

export const FIXTURE_FILES = import.meta.glob<string>('../../content/legal/__fixtures__/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export function fixtureCatalogue(): LegalCatalogue {
  return buildLegalCatalogue(FIXTURE_FILES);
}

export const FIXTURE_CONTACTS: LegalContacts = {
  privacy: 'privacy@example.invalid',
  youth: 'youth@example.invalid',
};

export const NO_CONTACTS: LegalContacts = { privacy: null, youth: null };
