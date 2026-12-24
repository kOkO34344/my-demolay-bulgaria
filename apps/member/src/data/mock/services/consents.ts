import { CONSENT_DOCUMENT_VERSIONS, type ConsentStatus, type ConsentVersions } from '@/domain';
import type { MemberRecord } from '@/data/store';
import { consentStatusOf } from '@/domain/rules/consents';
import { needsParentConsent } from '@/domain/rules/people';
import { clock } from '@/lib/clock';

/**
 * The versions the demo backend calls current: the launch version, unless a test bumps them
 * (`setMockConsentVersions`). The data layer does not read the legal files; a test in
 * `features/legal` keeps the launch version equal to them.
 */
let override: Partial<ConsentVersions> | null = null;

export function currentConsentVersions(): ConsentVersions {
  return {
    privacy: CONSENT_DOCUMENT_VERSIONS.privacy,
    terms: CONSENT_DOCUMENT_VERSIONS.terms,
    photo: CONSENT_DOCUMENT_VERSIONS.photo,
    ...override,
  };
}

/** Test hook: a version bump. Pass null to go back to the launch version (the setup does it after each test). */
export function setMockConsentVersions(next: Partial<ConsentVersions> | null): void {
  override = next;
}

/** `consent_status()` for one stored member. */
export function consentStatusFor(member: MemberRecord): ConsentStatus {
  return consentStatusOf(
    member.private.consents,
    currentConsentVersions(),
    needsParentConsent(member.private.birthDate, clock.now()),
  );
}
