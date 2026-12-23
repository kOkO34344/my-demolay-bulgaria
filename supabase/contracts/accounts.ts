import { z } from 'zod';

import { personRefSchema } from './foundation';

/**
 * Accounts contracts (M3.5): the zod schemas the shape check parses the accounts RPCs with. The TS
 * domain types are not edited in M3; the differences from them are overrides, listed as M4
 * prerequisites:
 *  - InvitationView gains the optional one-time `token` and `link` (create and resend only);
 *  - InvitationPreview is slim (no email, names, DeM IDs or ids; the e-mail is masked);
 *  - AudienceInsights counts are `number | null` (k-anonymity suppression) and add `suppressed`
 *    and `minGroupSize`;
 *  - the verification_list child check is `{found, inVerifierScope}` plus `personRef` and `chapterId`
 *    only inside the verifier's scope.
 */

const localized = z.strictObject({ en: z.string(), bg: z.string() });
const iso = z.string();

export const signupOptionsSchema = z.strictObject({
  chapters: z.array(z.strictObject({ id: z.uuid(), name: localized })),
  consentVersions: z.strictObject({ privacy: z.string(), terms: z.string(), photo: z.string() }),
});

export const invitationPreviewSchema = z.strictObject({
  valid: z.literal(true),
  chapterName: localized,
  memberType: z.string(),
  inviterName: localized,
  expiresAt: iso,
  emailHint: z.string(),
  // added by M2d.1 (claim invitations); optional so older mocks still parse
  kind: z.enum(['staff', 'claim', 'minor_claim']).optional(),
  needsBirthDate: z.boolean().optional(),
  isMinor: z.boolean().optional(),
  underParentConsentAge: z.boolean().optional(),
  requiresParentEmail: z.boolean().optional(),
});

export const invitationViewSchema = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  memberType: z.string(),
  chapterId: z.uuid(),
  demId: z.string().nullable(),
  childDemId: z.string().nullable(),
  invitedBy: personRefSchema.nullable(),
  preApproved: z.boolean(),
  createdAt: iso,
  expiresAt: iso,
  acceptedAt: iso.nullable(),
  acceptedUserId: z.string().nullable(),
  revokedAt: iso.nullable(),
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']),
  token: z.string().optional(),
  link: z.string().optional(),
});

export const invitationListSchema = z.strictObject({
  items: z.array(invitationViewSchema),
  total: z.number(),
});

const verificationChild = z
  .strictObject({
    found: z.boolean(),
    inVerifierScope: z.boolean(),
    personRef: personRefSchema.optional(),
    chapterId: z.uuid().optional(),
  })
  .nullable();

export const verificationRequestSchema = z.strictObject({
  userId: z.uuid(),
  displayName: localized,
  memberType: z.string(),
  chapterId: z.uuid(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  birthDate: z.string().nullable(),
  consents: z.array(z.strictObject({ kind: z.string(), version: z.string(), acceptedAt: iso })),
  claimedDemId: z.string().nullable(),
  childDemId: z.string().nullable(),
  submittedAt: iso,
  emailVerifiedAt: iso.nullable(),
  phoneVerifiedAt: iso.nullable(),
  invitedBy: personRefSchema.nullable(),
  checks: z.strictObject({
    age: z.number().nullable(),
    ageProblem: z.string().nullable(),
    demIdHolder: personRefSchema.nullable(),
    child: verificationChild,
  }),
});
export const verificationListSchema = z.array(verificationRequestSchema);

export const verificationDecisionSchema = z.strictObject({
  userId: z.uuid(),
  decision: z.enum(['approve', 'reject']),
  displayName: localized,
});

const answers = z.strictObject({
  interests: z.array(z.string()),
  availability: z.array(z.string()),
  helpOffers: z.array(z.string()),
});

export const onboardingStatusSchema = z.looseObject({
  state: z.string(),
  ageBand: z.string().nullable(),
  memberType: z.string(),
  answers: answers.nullable(),
  questions: z.looseObject({}),
});

const counts = z.record(z.string(), z.number().nullable());
export const audienceInsightsSchema = z.strictObject({
  chapterId: z.uuid().nullable(),
  members: z.number().nullable(),
  respondents: z.number().nullable(),
  interests: counts,
  availability: counts,
  ageBands: z.strictObject({
    '12_17': z.number().nullable(),
    '18_20': z.number().nullable(),
    '21_29': z.number().nullable(),
    '30_plus': z.number().nullable(),
  }),
  helpOffers: counts,
  minGroupSize: z.number(),
  suppressed: z.boolean(),
});

/** public.mfa_status(): the caller's own two-step state (20260101930420_mfa_enforcement.sql). */
export const mfaStatusSchema = z.strictObject({
  required: z.boolean(),
  enforced: z.boolean(),
  enrolled: z.boolean(),
  level: z.enum(['aal1', 'aal2']),
});
