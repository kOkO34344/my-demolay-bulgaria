import { z } from 'zod';

/**
 * Edge function contracts (M4a decision 16, "Function contracts handed to M4b" in
 * docs/milestones/M4a.md). M4a's app side and its test-side fakes call these functions; M4b
 * implements them under supabase/functions/<name> and extends this file (for example with
 * `avatar-resize`) instead of creating a second one.
 *
 * Rules for this file: it imports only `zod`, so the Deno functions can import it too; it has no
 * side effects and imports nothing from vitest (gen-db.ts and shape-check.ts import every contract
 * file eagerly); no export ends in `_FIELDS` (gen-db.ts reads those as table shapes). The enums
 * below repeat the app's domain constants because `@/domain` is not reachable from Deno;
 * supabase/functions-contract.test.ts pins them to the domain.
 *
 * Every function answers `Content-Type: application/json`. An error is the body
 * `{ error: { status, key, params?, field?, retryAfterSeconds? } }` with the same HTTP status.
 * The function names are the paths under `/functions/v1/`.
 */

export const FUNCTION_NAMES = ['signup', 'resource-download', 'invitation-email'] as const;
export type FunctionName = (typeof FUNCTION_NAMES)[number];

export const FUNCTION_ERROR_STATUSES = [401, 403, 404, 409, 413, 415, 422, 429, 500, 503] as const;
export type FunctionErrorStatus = (typeof FUNCTION_ERROR_STATUSES)[number];

/** Same values as `MEMBER_TYPES` in apps/member/src/domain/types/access.ts. */
export const SIGNUP_MEMBER_TYPES = ['active', 'senior', 'advisor', 'parent'] as const;
/** Same values as `CONSENT_KINDS` in apps/member/src/domain/types/members.ts. */
export const SIGNUP_CONSENT_KINDS = ['privacy', 'terms', 'photo'] as const;
/** The message language of a member (`members.language`, M4a decision 42). */
export const MESSAGE_LANGUAGES = ['bg', 'en'] as const;
export type MessageLanguage = (typeof MESSAGE_LANGUAGES)[number];

const uuid = z.uuid();
const isoDateTime = z.iso.datetime({ offset: true });
const sixDigits = z.string().regex(/^\d{6}$/);
const errorParam = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** The error body every function returns with a non-2xx status. */
export const functionErrorBodySchema = z.strictObject({
  error: z.strictObject({
    status: z.literal(FUNCTION_ERROR_STATUSES),
    /** An i18n key the app can show, e.g. `common.errors.rateLimited`. */
    key: z.string().min(1),
    params: z.record(z.string(), errorParam).optional(),
    /** The input field the error belongs to, when there is one. */
    field: z.string().min(1).optional(),
    retryAfterSeconds: z.number().int().nonnegative().optional(),
  }),
});
export type FunctionErrorBody = z.infer<typeof functionErrorBodySchema>;

// ---- signup (anonymous: anon key, no session) --------------------------------------------------

/**
 * What the signup screen sends to `start`. Keys match `SignupInput` in the app and the keys that
 * `signup_start(p jsonb, ...)` reads; SQL validates the values. `language` is the interface
 * language when the signup starts (M4a decision 42); without it SQL stores `bg`.
 */
export const signupFunctionInputSchema = z.strictObject({
  memberType: z.enum(SIGNUP_MEMBER_TYPES),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  phone: z.string(),
  birthDate: z.string(),
  chapterId: z.string(),
  demId: z.string().nullable(),
  childDemId: z.string().nullable(),
  password: z.string(),
  consents: z.strictObject({ privacy: z.boolean(), terms: z.boolean(), photo: z.boolean() }),
  /** The document versions the client was shown (from `signup_options`); SQL refuses a stale one. */
  consentVersions: z.strictObject({ privacy: z.string(), terms: z.string(), photo: z.string() }),
  invitationToken: z.string().nullable().optional(),
  language: z.enum(MESSAGE_LANGUAGES).optional(),
  /** A minor's claim only (M2d): the parent's email, required below 18; SQL validates it. */
  parentEmail: z.string().optional(),
});
export type SignupFunctionInput = z.infer<typeof signupFunctionInputSchema>;

export const signupRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), input: signupFunctionInputSchema }),
  z.strictObject({ action: z.literal('resend'), signupId: uuid }),
  z.strictObject({
    action: z.literal('verify'),
    signupId: uuid,
    emailCode: sixDigits,
    phoneCode: sixDigits,
  }),
]);
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const signupStartResponseSchema = z.strictObject({ signupId: uuid, expiresAt: isoDateTime });
export const signupResendResponseSchema = z.strictObject({ expiresAt: isoDateTime });
export const signupVerifyResponseSchema = z.discriminatedUnion('verified', [
  z.strictObject({
    verified: z.literal(true),
    status: z.enum(['pending_verification', 'active']),
  }),
  z.strictObject({
    verified: z.literal(false),
    error: z.enum(['signup.errors.wrongCode', 'signup.errors.tooManyAttempts']),
    field: z.enum(['emailCode', 'phoneCode']).nullable(),
    attemptsLeft: z.number().int().nonnegative(),
  }),
]);
export type SignupStartResponse = z.infer<typeof signupStartResponseSchema>;
export type SignupResendResponse = z.infer<typeof signupResendResponseSchema>;
export type SignupVerifyResponse = z.infer<typeof signupVerifyResponseSchema>;

// ---- resource-download (signed-in member) -----------------------------------------------------

export const resourceDownloadRequestSchema = z.strictObject({ resourceId: uuid });
export type ResourceDownloadRequest = z.infer<typeof resourceDownloadRequestSchema>;

/** `url` is valid for at most 60 seconds; `watermarkedFor` is set for rituals only. */
export const resourceDownloadResponseSchema = z.strictObject({
  url: z.url({ protocol: /^https?$/ }),
  fileName: z.string().min(1),
  contentType: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  requestedAt: isoDateTime,
  watermarkedFor: z.strictObject({ en: z.string(), bg: z.string() }).nullable(),
});
export type ResourceDownloadResponse = z.infer<typeof resourceDownloadResponseSchema>;

// ---- invitation-email (signed-in inviter) -----------------------------------------------------

/**
 * The raw token returned once by `invitation_create` or `invitation_resend`; never a link. The
 * function checks the caller, the token hash and the invitation's state, builds the link itself
 * from an allow-listed origin and mails the invitation's own address only. Any other key (such as
 * `link`) is refused by the strict schema.
 */
export const invitationEmailRequestSchema = z.strictObject({
  invitationId: uuid,
  token: z.string().min(1),
});
export const invitationEmailResponseSchema = z.strictObject({ queued: z.literal(true) });
export type InvitationEmailRequest = z.infer<typeof invitationEmailRequestSchema>;
export type InvitationEmailResponse = z.infer<typeof invitationEmailResponseSchema>;

/** Request and success-response schemas per function, for the app's caller and the fakes. */
export const FUNCTION_CONTRACTS = {
  signup: { request: signupRequestSchema },
  'resource-download': {
    request: resourceDownloadRequestSchema,
    response: resourceDownloadResponseSchema,
  },
  'invitation-email': {
    request: invitationEmailRequestSchema,
    response: invitationEmailResponseSchema,
  },
} as const satisfies Record<FunctionName, { request: z.ZodType; response?: z.ZodType }>;
