import type { Role, Scope } from './access';
import type { ID, ISODate, ISODateTime, LocalizedText, PersonRef } from './common';

/**
 * Registry import: the member list exported from the DeMolay International database arrives as a CSV
 * file that the browser checks and sends in batches. The server turns it into a plan, an
 * administrator reviews it and applies it:
 *   CSV export → staged rows → plan → registry people → Imported position → Position-to-role mapping
 *   → Application role → Permissions and scope
 * An import never creates accounts, never edits members and never suspends anyone. The type names
 * keep the `Sync*` prefix (decision 4).
 */

export const SYNC_JOB_STATUSES = [
  'staging',
  'validated',
  'applying',
  'applied',
  'failed',
  'discarded',
] as const;
export type SyncJobStatus = (typeof SYNC_JOB_STATUSES)[number];

/** Statuses of an import that has not finished yet (only one may exist at a time). */
export const OPEN_SYNC_JOB_STATUSES = ['staging', 'validated', 'applying'] as const;

export interface SyncJob {
  id: ID;
  /** The only value taken from the file that is recorded (also in the audit log). */
  filename: string;
  status: SyncJobStatus;
  rowCount: number;
  uploadedBy: PersonRef | null;
  uploadedAt: ISODateTime;
  appliedAt: ISODateTime | null;
  /** Zeros until the first validation. */
  counts: SyncCounts;
}

export interface SyncCounts {
  imported: number;
  updated: number;
  unchanged: number;
  deactivated: number;
}

export interface SyncError {
  externalRef: string;
  code?: string;
  message: LocalizedText;
}

export interface PositionChange {
  userId: ID;
  displayName: LocalizedText;
  fromCode: string | null;
  toCode: string | null;
  fromTitle: LocalizedText | null;
  toTitle: LocalizedText | null;
}

export interface RoleChange {
  userId: ID;
  displayName: LocalizedText;
  fromRole: Role | null;
  toRole: Role | null;
  scope: Scope | null;
  mappingId: ID | null;
}

export interface SyncResult {
  jobId: ID;
  counts: SyncCounts;
  errors: SyncError[];
  positionChanges: PositionChange[];
  roleChanges: RoleChange[];
}

export const SYNC_EXCEPTION_KINDS = [
  'unmapped_position',
  'duplicate_member',
  'unknown_chapter',
  'conflict',
  'left_registry',
  'missing_consent',
  'identity_mismatch',
] as const;
export type SyncExceptionKind = (typeof SYNC_EXCEPTION_KINDS)[number];

export const SYNC_EXCEPTION_STATUSES = ['open', 'resolved', 'ignored'] as const;
export type SyncExceptionStatus = (typeof SYNC_EXCEPTION_STATUSES)[number];

export const SYNC_RESOLUTION_ACTIONS = [
  'map_position',
  'merge_records',
  'assign_chapter',
  'accept_external',
  'keep_local',
  'manual',
] as const;
export type SyncResolutionAction = (typeof SYNC_RESOLUTION_ACTIONS)[number];

export interface SyncExceptionResolution {
  /** null for an ignored exception, as in the database. */
  action: SyncResolutionAction | null;
  note: string;
  resolvedBy: ID;
  resolvedAt: ISODateTime;
  mappingId: ID | null;
}

export interface SyncException {
  id: ID;
  jobId: ID | null;
  kind: SyncExceptionKind;
  /** Reference of the row in the registry export, e.g. "REG-10432". */
  externalRef: string;
  details: LocalizedText;
  status: SyncExceptionStatus;
  resolution: SyncExceptionResolution | null;
  createdAt: ISODateTime;
}

export interface SyncJobDetail {
  job: SyncJob;
  result: SyncResult | null;
  exceptions: SyncException[];
}

/** Registry import health (`registry_status`). */
export interface IntegrationStatus {
  lastImportAt: ISODateTime | null;
  lastImportStatus: SyncJobStatus | null;
  importedMemberCount: number;
  openExceptionCount: number;
}

export interface SyncExceptionQuery {
  status?: SyncExceptionStatus | 'all';
  kind?: SyncExceptionKind | 'all';
  jobId?: ID;
}

export interface ResolveSyncExceptionInput {
  action: SyncResolutionAction;
  /** 1 to 1000 characters. */
  note: string;
  /** Required for `map_position`. */
  mappingId?: ID | null;
  /** Required for `assign_chapter`. */
  chapterId?: ID | null;
}

export const REGISTRY_MEMBER_TYPES = ['active', 'senior', 'advisor'] as const;
export type RegistryMemberType = (typeof REGISTRY_MEMBER_TYPES)[number];

export const REGISTRY_STATUSES = ['active', 'left'] as const;
export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];

/**
 * One row of the registry export as the browser sends it. Names and the date of birth are used
 * once, to compute the identity key, and are never stored. E-mail, phone and address are not part
 * of the contract.
 */
export interface RegistryRowInput {
  rowNo: number;
  externalRef: string;
  demId: string;
  firstName: string;
  lastName: string;
  birthDate: ISODate;
  chapterCode: string;
  positionCode?: string | null;
  positionTitleEn?: string | null;
  positionTitleBg?: string | null;
  memberType: RegistryMemberType;
  parentalConsentDate?: ISODate | null;
  registryStatus: RegistryStatus;
}

export interface CreateImportInput {
  filename: string;
  /** Lowercase SHA-256 of the file bytes (64 hex characters). */
  sha256: string;
  rowCount: number;
}

/** What the server planned for one staged row. */
export const REGISTRY_PLAN_ACTIONS = ['import', 'update', 'unchanged', 'left', 'skip'] as const;
export type RegistryPlanAction = (typeof REGISTRY_PLAN_ACTIONS)[number];

export interface ValidateImportResult {
  importId: ID;
  /** Hash of the plan; `applyImport` needs it so that a changed mapping or chapter code is noticed. */
  planHash: string;
  counts: SyncCounts;
  exceptionCount: number;
}

/** Registry import prototype: sample file offered in demo mode only. */
export interface DemoSample {
  filename: string;
  csv: string;
}
