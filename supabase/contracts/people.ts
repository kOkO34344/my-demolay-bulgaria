import { z } from 'zod';

/**
 * People registry contracts (M2d.1): the zod schemas the shape check parses the registry RPCs with. M2d.2's mock and M2d.9's
 * adapters use exactly these RPC names, argument keys and result shapes.
 *
 * Arguments (jsonb keys, camelCase):
 *  - people_list / enrichment_list / chapter_people_list: { page?, pageSize?, q?, chapterId?, memberType?, status?, claimState?, wave? }
 *    (wave 0 means "no wave"); chapter_people_list(p_chapter uuid, p_query jsonb) takes { page?, pageSize? }.
 *  - person_update(p_id, p, p_request_id): p holds any of firstName{en,bg}, lastName{en,bg}, middleName{en,bg}, chapterId, memberType,
 *    diStatus, advisorStatus, positions, email, phone, address{line,city,postalCode,country}, birthDate, demId (sysadmin only).
 *  - person_set_wave(p_ids uuid[], p_wave smallint | null, p_request_id); wave_preview(p_wave, p_filter {chapterId?}); wave_close(p_wave, p_request_id).
 *  - service_wave_claim_batch(p_wave, p_actor, p_filter {personIds?, chapterId?, reminder?}, p_request_id).
 *  - claim_confirm(p {address?, birthDate?, parentEmail?, corrections?}, p_request_id); claim_set_step(p_step).
 *  - claim_chapter_pick(p_chapter, p_request_id) and claim_birth_date_confirm(p_birth_date, p_request_id): answer the first sign-in
 *    questions (confirmFields) of the caller's own record; both return the claim_mine shape. claim_chapter_options() lists the chapters.
 *  - my_parent_children(): the caller's children with the consent flag.
 *  - enrichment_submit(p {interestsText?, studyWorkField?, skillsToDevelop?, preferredEventType?, socialMedia?}).
 *  - minor_review_decide(p_child_id, p_decision 'approve' | 'reject', p_reason, p_request_id).
 * No result holds a restricted field except person_restricted_get and enrichment_list, and no list holds a birth date, address or
 * e-mail address.
 */

const localized = z.strictObject({ en: z.string(), bg: z.string() });
const maybeLocalized = z.strictObject({ en: z.string().nullable(), bg: z.string().nullable() });
const iso = z.string();

export const memberTypeSchema = z.enum(['active', 'senior', 'advisor']);
export const claimStateSchema = z.enum([
  'unclaimed',
  'invited',
  'claimed',
  'minor_waiting',
  'lost',
]);
/** The questions a person answers at the first sign-in: a chapter (none on file), a birth date (eScribe and the ledger differ). */
export const confirmFieldSchema = z.enum(['chapter', 'birthDate']);
export const chapterKindSchema = z.enum(['chapter', 'at_large', 'national_staff']);
export const claimStepSchema = z.enum([
  'confirm',
  'photo',
  'enrichment',
  'chapter',
  'questionnaire',
  'done',
]);

const pageOf = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    items: z.array(item),
    total: z.number(),
    page: z.number(),
    pageSize: z.number(),
  });

const addressSchema = z.strictObject({
  line: z.string().nullable(),
  city: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
});

const positionSchema = z.object({
  code: z.string().optional(),
  title: z.string(),
  chapterCode: z.string().optional(),
  since: z.string().optional(),
});

export const peopleListItemSchema = z.strictObject({
  id: z.uuid(),
  demId: z.string().nullable(),
  displayName: localized,
  memberType: memberTypeSchema,
  chapterId: z.uuid(),
  chapterKind: chapterKindSchema,
  diStatus: z.string().nullable(),
  claimState: claimStateSchema,
  wave: z.number().nullable(),
  hasEmail: z.boolean(),
  hasPhone: z.boolean(),
  hasBirthDate: z.boolean(),
  isMinor: z.boolean(),
  ageBand: z.string().nullable(),
});
export const peopleListSchema = pageOf(peopleListItemSchema);

export const personViewSchema = z.strictObject({
  id: z.uuid(),
  demId: z.string().nullable(),
  firstName: localized,
  lastName: localized,
  middleName: maybeLocalized,
  displayName: localized,
  memberType: memberTypeSchema,
  effectiveMemberType: memberTypeSchema,
  status: z.string(),
  diStatus: z.string().nullable(),
  advisorStatus: z.string().nullable(),
  chapterId: z.uuid(),
  chapterKind: chapterKindSchema,
  chapterCode: z.string().nullable(),
  majorityOn: z.string().nullable(),
  birthDate: z.string().nullable(),
  birthDateSelfDeclared: z.boolean(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: addressSchema,
  positions: z.array(positionSchema),
  wave: z.number().nullable(),
  claimState: claimStateSchema,
  claimedAt: iso.nullable(),
  claimSentAt: iso.nullable(),
  claimSendCount: z.number(),
  corrections: z.string().nullable(),
  isMinor: z.boolean(),
  ageBand: z.string().nullable(),
  source: z.enum(['di_csv', 'ledger', 'manual']),
  ledgerMatched: z.boolean(),
  confirmFields: z.array(confirmFieldSchema),
  createdAt: iso,
  updatedAt: iso,
});

const jsonList = z.array(z.record(z.string(), z.unknown()));
export const personRestrictedSchema = z.strictObject({
  id: z.uuid(),
  beliefAnswer: z.string().nullable(),
  isMason: z.boolean().nullable(),
  sponsorNames: z.array(z.string()),
  sponsorLodge: z.string().nullable(),
  sponsorLodgeTown: z.string().nullable(),
  parent1Name: z.string().nullable(),
  parent1Status: z.string().nullable(),
  parent2Name: z.string().nullable(),
  parent2Status: z.string().nullable(),
  employerName: z.string().nullable(),
  jobTitle: z.string().nullable(),
  employerCity: z.string().nullable(),
  spouseName: z.string().nullable(),
  spouseJob: z.string().nullable(),
  children: jsonList,
  degreeDates: jsonList,
  awards: jsonList,
  advisoryCouncilHistory: jsonList,
  diHistory: jsonList,
  lccCourses: jsonList,
  diSessions: jsonList,
  socialNetworks: jsonList,
  ledgerImport: z.record(z.string(), z.unknown()),
  extraColumns: z.record(z.string(), z.unknown()),
});

export const chapterPeopleItemSchema = z.strictObject({
  id: z.uuid(),
  demId: z.string().nullable(),
  displayName: localized,
  memberType: memberTypeSchema,
  claimState: claimStateSchema,
  phone: z.string().nullable(),
  hasEmail: z.boolean(),
});
export const chapterPeopleListSchema = z.strictObject({
  items: z.array(chapterPeopleItemSchema),
  total: z.number(),
  page: z.number(),
  pageSize: z.number(),
});

export const socialAccountSchema = z.strictObject({ network: z.string(), handle: z.string() });

export const enrichmentMineSchema = z.strictObject({
  answered: z.boolean(),
  interestsText: z.string().nullable(),
  studyWorkField: z.string().nullable(),
  skillsToDevelop: z.string().nullable(),
  preferredEventType: z.string().nullable(),
  socialMedia: z.array(socialAccountSchema),
  completedAt: iso.nullable(),
  skippedAt: iso.nullable(),
});

export const enrichmentListItemSchema = z.strictObject({
  userId: z.uuid(),
  /** The person record claimed by this account; null when the account has none. */
  personId: z.uuid().nullable(),
  displayName: localized,
  chapterId: z.uuid(),
  chapterName: localized,
  interestsText: z.string().nullable(),
  studyWorkField: z.string().nullable(),
  skillsToDevelop: z.string().nullable(),
  preferredEventType: z.string().nullable(),
  socialMedia: z.array(socialAccountSchema),
  completedAt: iso.nullable(),
  skippedAt: iso.nullable(),
});
export const enrichmentListSchema = pageOf(enrichmentListItemSchema);

export const personSetWaveSchema = z.strictObject({
  updated: z.number(),
  wave: z.number().nullable(),
});

export const waveSchema = z.strictObject({
  wave: z.number(),
  label: localized,
  status: z.enum(['planned', 'open', 'closed']),
  opensOn: z.string().nullable(),
  openedAt: iso.nullable(),
  peopleCount: z.number(),
  claimedCount: z.number(),
  invitedCount: z.number(),
});
export const wavesListSchema = z.array(waveSchema);

export const wavePreviewSchema = z.strictObject({
  wave: z.number(),
  inWave: z.number(),
  eligible: z.number(),
  withoutEmail: z.number(),
  withoutDemId: z.number(),
  alreadyInvited: z.number(),
  alreadyClaimed: z.number(),
  minorsAmongEligible: z.number(),
  perChapter: z.array(
    z.strictObject({
      chapterId: z.uuid(),
      name: localized,
      inWave: z.number(),
      eligible: z.number(),
    }),
  ),
});

export const waveCloseSchema = z.strictObject({
  wave: z.number(),
  status: z.literal('closed'),
});

/** service_wave_claim_batch: the raw token is returned once and never stored. */
export const claimBatchSchema = z.array(
  z.strictObject({ invitationId: z.uuid(), token: z.string(), personId: z.uuid() }),
);

/** service_person_import: counts only. */
export const personImportResultSchema = z.strictObject({
  created: z.number(),
  updated: z.number(),
  unchanged: z.number(),
});

/** service_person_import: one entry of p.people (the argument, for the script and the mock). */
export const personImportEntrySchema = z.strictObject({
  core: z.record(z.string(), z.unknown()),
  restricted: z.record(z.string(), z.unknown()),
  extraColumns: z.record(z.string(), z.unknown()),
  sourceHash: z.string().length(64),
  ledger: z.record(z.string(), z.unknown()).optional(),
});
export const personImportArgSchema = z.strictObject({
  people: z.array(personImportEntrySchema).max(100),
});

export const seniorRunSchema = z.strictObject({
  promotedMembers: z.number(),
  promotedPeople: z.number(),
});

/** claim_mine, claim_confirm and claim_set_step: the member's own record, never restricted data. */
export const claimMineSchema = z.strictObject({
  person: z
    .strictObject({
      id: z.uuid(),
      demId: z.string().nullable(),
      firstName: localized,
      lastName: localized,
      memberType: memberTypeSchema,
      chapterId: z.uuid(),
      chapterKind: chapterKindSchema,
      chapterName: localized,
      birthDate: z.string().nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      address: addressSchema,
      confirmedAt: iso.nullable(),
      corrections: z.string().nullable(),
    })
    .nullable(),
  missingFields: z.array(z.enum(['birthDate', 'phone', 'address'])),
  confirmFields: z.array(confirmFieldSchema),
  step: claimStepSchema,
});

/** claim_chapter_options: the active chapters a person without a chapter may pick (empty when no question is open). */
export const claimChapterOptionsSchema = z.array(z.strictObject({ id: z.uuid(), name: localized }));

/** my_parent_children: the children of a parent, pending parents included. A flag, never a birth date. */
export const parentChildrenSchema = z.array(
  z.strictObject({
    id: z.uuid(),
    displayName: localized,
    parentConsent: z.enum(['needed', 'given', 'not_needed']),
  }),
);

export const minorReviewItemSchema = z.strictObject({
  childId: z.uuid(),
  parentId: z.uuid().nullable(),
  child: z.strictObject({
    displayName: localized,
    chapterId: z.uuid(),
    age: z.number().nullable(),
    memberType: z.string(),
  }),
  parent: z
    .strictObject({
      displayName: localized,
      chapterId: z.uuid(),
      age: z.number().nullable(),
      status: z.string(),
    })
    .nullable(),
  parentAccountExists: z.boolean(),
  underParentConsentAge: z.boolean(),
  parentConsentExists: z.boolean(),
  parentEmailDomain: z.string(),
  status: z.enum(['waiting_parent', 'waiting_consent', 'ready']),
  note: z.string().nullable(),
});
export const minorReviewListSchema = z.array(minorReviewItemSchema);

export const minorReviewDecisionSchema = z.strictObject({
  childId: z.uuid(),
  parentId: z.uuid().nullable(),
  decision: z.enum(['approve', 'reject']),
});

export const parentLinkSchema = z.strictObject({
  parentId: z.uuid(),
  childId: z.uuid(),
  linked: z.boolean(),
});

export const parentConsentSchema = z.strictObject({
  childId: z.uuid(),
  given: z.literal(true),
});

/** invitation_preview (replaced by M2d.1): the claim fields added to the accounts schema; no birth date, address or phone. */
export const claimInvitationPreviewSchema = z.strictObject({
  valid: z.literal(true),
  chapterName: localized,
  memberType: z.string(),
  inviterName: localized,
  expiresAt: iso,
  emailHint: z.string(),
  kind: z.enum(['staff', 'claim', 'minor_claim']),
  needsBirthDate: z.boolean(),
  isMinor: z.boolean(),
  underParentConsentAge: z.boolean(),
  requiresParentEmail: z.boolean(),
});
