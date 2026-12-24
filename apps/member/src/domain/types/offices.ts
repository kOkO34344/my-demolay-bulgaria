import type { Role } from './access';
import type { ID, ISODate, ISODateTime, LocalizedText } from './common';

/**
 * Chapter governance: the offices of DI Rules and Regulations 317.1 and their one-year terms
 * (docs/milestones/M2e.md, M2e.1 and M2e.2). The SQL catalogue `app.offices` (band 94) and the
 * TypeScript catalogue in `domain/offices.ts` hold the same literal list.
 */

/**
 * Office codes in the order of the Протокол: the 22 stations, the Organist (317.1(q), not on the
 * template), the Chairman (Advisory Council) and the National Master Councillor.
 */
export const OFFICE_CODES = [
  'mc',
  'sentinel',
  'sc',
  'standard_bearer',
  'jc',
  'almoner',
  'treasurer',
  'orator',
  'scribe',
  'preceptor_1',
  'preceptor_2',
  'preceptor_3',
  'preceptor_4',
  'preceptor_5',
  'preceptor_6',
  'preceptor_7',
  'chaplain',
  'senior_deacon',
  'junior_deacon',
  'senior_steward',
  'junior_steward',
  'marshal',
  'organist',
  'chairman',
  'nat_mc',
] as const;
export type OfficeCode = (typeof OFFICE_CODES)[number];

export const OFFICE_LEVELS = ['chapter', 'advisory', 'national'] as const;
export type OfficeLevel = (typeof OFFICE_LEVELS)[number];

/**
 * Who may hold the office (317.4 with the owner's deviation for the Treasurer):
 *  - active_member:    an active member, not a senior (the elected and most appointed offices);
 *  - adult_or_advisor: an adult member, a senior or an advisor (the Scribe; the Chairman must be an advisor);
 *  - any_member:       any active member, senior or advisor, a minor included (the Treasurer).
 */
export const OFFICE_AGE_RULES = ['active_member', 'adult_or_advisor', 'any_member'] as const;
export type OfficeAgeRule = (typeof OFFICE_AGE_RULES)[number];

/** The capacities that may record an office (`app.offices.recorded_by`). */
export const OFFICE_RECORDERS = ['scribe_from_minutes', 'mc', 'chairman', 'sysadmin'] as const;
export type OfficeRecorder = (typeof OFFICE_RECORDERS)[number];

export interface OfficeDefinition {
  code: OfficeCode;
  /** Station number on the Протокол; null for the Organist, the Chairman and the NMC. */
  stationNo: number | null;
  level: OfficeLevel;
  /** The role an open term projects (source `office`); null for a title-only office. */
  grantsRole: Role | null;
  recordedBy: readonly OfficeRecorder[];
  elected: boolean;
  ageRule: OfficeAgeRule;
  sortOrder: number;
}

export const OFFICE_TERM_STATES = ['current', 'holding_over', 'ended'] as const;
/** Derived, never stored: open and on or before `endsOn`; open after it (317.8); closed. */
export type OfficeTermState = (typeof OFFICE_TERM_STATES)[number];

export const OFFICE_BASES = ['minutes', 'gap_answer', 'admin'] as const;
/** What a recorded term rests on: approved minutes, an answer to a gap question, or a sysadmin's reason. */
export type OfficeBasis = (typeof OFFICE_BASES)[number];

export const OFFICE_CLOSE_REASONS = [
  'succeeded',
  'resigned',
  'vacated_absence',
  'aged_out',
  'removed',
  'ineligible',
  'correction',
  'other',
] as const;
export type OfficeCloseReason = (typeof OFFICE_CLOSE_REASONS)[number];

/** The reasons a person may pick when ending an office (the rest are set by the system). */
export const OFFICE_END_REASONS = ['resigned', 'removed', 'vacated_absence', 'other'] as const;
export type OfficeEndReason = (typeof OFFICE_END_REASONS)[number];

/** Refusal reasons of the recorder rule (M2e.1 rule 1), in the order SQL checks them. */
export const OFFICE_REFUSALS = [
  'missing_permission',
  'scope_not_covered',
  'office_not_recordable',
  'self_action',
  'minutes_required',
] as const;
export type OfficeRefusal = (typeof OFFICE_REFUSALS)[number];

/** A stored term (`public.office_terms`). */
export interface OfficeTerm {
  id: ID;
  /** Null for the National Master Councillor. */
  chapterId: ID | null;
  officeCode: OfficeCode;
  /** The M2d registry record; null for a member who signed up without one. */
  personId: ID | null;
  /** The member account; null until the person signs in. At least one of the two is set. */
  userId: ID | null;
  startsOn: ISODate;
  /** Exactly one year: `startsOn` + 1 year − 1 day. */
  endsOn: ISODate;
  closedOn: ISODate | null;
  closeReason: OfficeCloseReason | null;
  basis: OfficeBasis;
  minutesId: ID | null;
  gapAnswerId: ID | null;
  /** User id of the person who recorded the term. */
  recordedBy: ID;
  /** The sysadmin's reason (basis `admin`), or the note of a correction. */
  reason: string | null;
  createdAt: ISODateTime;
}

/** Who holds (or held) an office: names only, never contact data. */
export interface OfficeHolder {
  personId: ID | null;
  userId: ID | null;
  displayName: LocalizedText;
  /** False until the person signs in: the term is stored, access starts with the claim. */
  hasAccount: boolean;
}

/** A term as screens show it. */
export interface OfficeTermView {
  id: ID;
  chapterId: ID | null;
  officeCode: OfficeCode;
  state: OfficeTermState;
  holder: OfficeHolder;
  startsOn: ISODate;
  endsOn: ISODate;
  closedOn: ISODate | null;
  closeReason: OfficeCloseReason | null;
  /** Only for holders of `office.record` and the admins; null for other readers. */
  basis: OfficeBasis | null;
  minutesId: ID | null;
  /** Only for holders of `office.record` and the admins. */
  recordedBy: { id: ID; displayName: LocalizedText } | null;
}

/** One office of a chapter on the Offices panel: the open term, if any. */
export interface OfficeSlot {
  officeCode: OfficeCode;
  /** The open term (current or holding over), or null when the office is vacant. */
  term: OfficeTermView | null;
}

export interface ChapterOfficers {
  chapterId: ID;
  /** The 23 chapter offices plus the Chairman, in the order of the Протокол. */
  slots: OfficeSlot[];
  /** Whether the reader also sees ended terms and the basis (`office.record` or an admin). */
  canSeeHistory: boolean;
}

export interface OfficeTermQuery {
  /** Null with `officeCode: 'nat_mc'` for the national office. */
  chapterId: ID | null;
  officeCode?: OfficeCode;
  /** Include closed terms (history); default false. */
  includeEnded?: boolean;
}

/** Identifies the person recorded: a registry record, a member account, or both. */
export interface OfficePersonInput {
  personId: ID | null;
  userId: ID | null;
}

export interface RecordOfficeInput extends OfficePersonInput {
  /** Null only for `nat_mc`. */
  chapterId: ID | null;
  officeCode: OfficeCode;
  startsOn: ISODate;
  basis: OfficeBasis;
  /** Required with basis `minutes`: approved minutes of the same chapter holding the decision. */
  minutesId?: ID | null;
  /** Required with basis `gap_answer` (M2e.5). */
  gapAnswerId?: ID | null;
  /** Required with basis `admin`: 5 to 500 characters. */
  reason?: string | null;
  /** Idempotency key: a replay returns the first result. */
  requestId?: string;
}

export interface EndOfficeInput {
  reason: OfficeEndReason;
  /** Up to 500 characters; required for `other`. */
  note?: string | null;
  /** The Scribe ends an elected office only from approved minutes recording the resignation or vacancy. */
  minutesId?: ID | null;
  requestId?: string;
}

/** Sysadmin only: fixes the start date (the end follows) or the closing date of a term. */
export interface CorrectTermInput {
  startsOn?: ISODate;
  closedOn?: ISODate | null;
  /** 5 to 500 characters. */
  reason: string;
}

export interface OfficeCheck {
  allowed: boolean;
  reason: OfficeRefusal | null;
}

/** What `recordOffice` returns: the new term and what moved with it. */
export interface RecordOfficeResult {
  term: OfficeTermView;
  /** The term this one succeeded (closed `succeeded`), if any. */
  closedTermId: ID | null;
  /** The role the term projects, when the person has an account. */
  projectedRole: Role | null;
  /** Manual role rows the office closed (owner answer 4 of 2026-12-24). */
  closedManualRoleIds: ID[];
}
