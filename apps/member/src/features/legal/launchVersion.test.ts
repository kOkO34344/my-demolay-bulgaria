import { describe, expect, it } from 'vitest';

import { CONSENT_DOCUMENT_VERSIONS, LAUNCH_LEGAL_VERSION } from '@/domain';

import { CONSENT_BUNDLES } from './legalContent';
import { fixtureCatalogue } from './legalFixtures.test-support';

/** The data layer does not read the legal files, so this test keeps its launch version equal to them. */
describe('the launch version of the legal documents', () => {
  it('is the version every consent kind of the legal files carries', () => {
    const catalogue = fixtureCatalogue();
    for (const kind of Object.keys(CONSENT_BUNDLES) as Array<keyof typeof CONSENT_BUNDLES>) {
      expect(catalogue.consentVersionOf(kind), kind).toBe(LAUNCH_LEGAL_VERSION);
      expect(CONSENT_DOCUMENT_VERSIONS[kind], kind).toBe(LAUNCH_LEGAL_VERSION);
    }
  });
});
