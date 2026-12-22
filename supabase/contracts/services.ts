import { z } from 'zod';

/**
 * Return values of the service-only functions of band 92 (M4b.1), called by the edge functions with
 * the service role. `outbox_claim` and the other set-returning functions answer an array of rows; the
 * schema here is one row. There is no shape manifest: manifest entries run as `authenticated`.
 *
 * Like `functions.ts` this file imports only `zod`, so the Deno functions can import it too; no export
 * ends in `_FIELDS` (gen-db.ts reads those as table shapes).
 */

/** Any Postgres `uuid`: seeded ids are plain hashes, which `z.uuid()` refuses. */
const uuid = z.guid();
const isoDateTime = z.iso.datetime({ offset: true });
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const language = z.enum(['bg', 'en']);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().nonnegative();
const params = z.record(z.string(), z.unknown());

/** One row of `outbox_claim`. */
export const outboxClaimRowSchema = z.strictObject({
  id: uuid,
  user_id: uuid,
  category: z.string(),
  key: z.string(),
  params,
  attempts: count,
  email: z.string(),
  language,
});
export type OutboxClaimRow = z.infer<typeof outboxClaimRowSchema>;

export const outboxDigestItemSchema = z.strictObject({
  id: uuid,
  category: z.string(),
  key: z.string(),
  params,
  createdAt: isoDateTime,
});
export type OutboxDigestItem = z.infer<typeof outboxDigestItemSchema>;

/** One row of `outbox_claim_digests`: one digest for one member. */
export const outboxDigestRowSchema = z.strictObject({
  user_id: uuid,
  email: z.string(),
  language,
  ids: z.array(uuid),
  items: z.array(outboxDigestItemSchema),
});
export type OutboxDigestRow = z.infer<typeof outboxDigestRowSchema>;

/** The outcomes `outbox_complete` accepts; it returns the number of rows changed. */
export const OUTBOX_OUTCOMES = ['sent', 'transient', 'permanent', 'skipped', 'release'] as const;
export type OutboxOutcome = (typeof OUTBOX_OUTCOMES)[number];
export const outboxCompleteSchema = count;

export const serviceCounterSchema = z.strictObject({
  allowed: z.boolean(),
  hits: count,
  max: count,
  resetsAt: isoDateTime,
});
export type ServiceCounter = z.infer<typeof serviceCounterSchema>;

export const serviceInvitationEmailSchema = z.string().nullable();

export const serviceInvitationSchema = z
  .strictObject({
    id: uuid,
    email: z.string(),
    invitedBy: uuid,
    chapterId: uuid,
    chapterName: localized,
    inviterName: localized,
    status: z.enum(['pending', 'accepted', 'revoked', 'expired']),
    expiresAt: isoDateTime,
    tokenOk: z.boolean(),
  })
  .nullable();
export type ServiceInvitation = z.infer<typeof serviceInvitationSchema>;

export const serviceMemberExistsSchema = z.boolean();
export const serviceMemberLanguageSchema = language;
/** `service_orphan_auth_user_ids` answers a list of ids. */
export const serviceOrphanAuthUserIdSchema = uuid;

export const serviceGateProbeSchema = z.strictObject({
  memberStatus: z.enum(['pending', 'active', 'suspended', 'expelled']).nullable(),
  bannedUntil: isoDateTime.nullable(),
  sessions: count,
  refreshTokens: count,
});
export type ServiceGateProbe = z.infer<typeof serviceGateProbeSchema>;

export const auditCheckpointSchema = z.strictObject({
  id: count,
  seq: count,
  rowHash: hex64,
  chainOk: z.boolean(),
  firstBadSeq: count.nullable(),
  previous: z.strictObject({ seq: count, rowHash: hex64 }).nullable(),
  takenAt: isoDateTime,
});
export type AuditCheckpoint = z.infer<typeof auditCheckpointSchema>;

export const CHECKPOINT_DELIVERIES = ['email', 'none', 'failed'] as const;
export type CheckpointDelivery = (typeof CHECKPOINT_DELIVERIES)[number];
/** `audit_checkpoint_mark` and `job_run_record` return nothing. */
export const serviceVoidSchema = z.union([z.null(), z.literal('')]);

/** `storage_orphans` and `watermark_leftovers` answer a list of object names. */
export const storageObjectNameSchema = z.string().min(1);

export const resourceUploadExpiredSchema = z.strictObject({ id: uuid, storage_path: z.string() });
export type ResourceUploadExpired = z.infer<typeof resourceUploadExpiredSchema>;

export const resourceUploadsForgetSchema = count;
export const servicePurgeRegistryRowsSchema = count;

export const purgeServiceDataSchema = z.strictObject({
  outboxDone: count,
  outboxFailed: count,
  counters: count,
  jobRuns: count,
  sinkMessages: count,
});
export type PurgeServiceData = z.infer<typeof purgeServiceDataSchema>;
