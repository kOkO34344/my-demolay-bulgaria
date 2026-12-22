/**
 * The canonical field list of the people registry and the header table of the eScribe export
 * (the owner's 73 headers, in file order). Shared by the import script (`scripts/people-import`,
 * M2d.3) and the app, so the two cannot drift. Pure data and functions; no personal data.
 *
 * A column with no mapped field is kept whole in `person_restricted.extra_columns` under its
 * header text: nothing in the file is left out (decision 7).
 */

/** Core fields of a person record (`person.read`). */
export const CORE_FIELDS = [
  'demId',
  'diStatus',
  'advisorStatus',
  'chapterCode',
  'birthDate',
  'firstNameEn',
  'middleNameEn',
  'lastNameEn',
  'majorityOn',
  'phone',
  'email',
  'addressLine',
  'city',
  'postalCode',
  'country',
  'positions',
] as const;
export type CoreField = (typeof CORE_FIELDS)[number];

/** Restricted fields (`person.restricted.read`). */
export const RESTRICTED_FIELDS = [
  'degreeDates',
  'parent1Status',
  'parent1Name',
  'parent2Status',
  'parent2Name',
  'isMason',
  'employerName',
  'jobTitle',
  'employerCity',
  'spouseName',
  'spouseJob',
  'awards',
  'advisoryCouncilHistory',
  'lccCourses',
  'diHistory',
  'socialNetworks',
  'diSessions',
  'children',
] as const;
export type RestrictedField = (typeof RESTRICTED_FIELDS)[number];

/** Fields with no source column in the export (filled by a manual override or a later form). */
export const FIELDS_WITHOUT_SOURCE = ['beliefAnswer', 'sponsorNames'] as const;
/** Filled from the ledger, never from the eScribe file. */
export const LEDGER_FIELDS = ['sponsorLodge', 'sponsorLodgeTown'] as const;

/** Required headers: a file without them aborts the run before any write. */
export const REQUIRED_HEADERS = ['DeMolay ID', 'Last Name'] as const;

export type ColumnTarget = 'core' | 'restricted' | 'extra';

export interface ColumnSpec {
  header: string;
  target: ColumnTarget;
  /** The field it feeds; null for `extra`. */
  field: CoreField | RestrictedField | null;
  /** For `degreeDates`: which degree the column holds. */
  degree?: 'initiatory' | 'demolay' | 'proficiency';
}

const core = (header: string, field: CoreField): ColumnSpec => ({ header, target: 'core', field });
const restricted = (header: string, field: RestrictedField): ColumnSpec => ({
  header,
  target: 'restricted',
  field,
});
const degree = (header: string, which: NonNullable<ColumnSpec['degree']>): ColumnSpec => ({
  header,
  target: 'restricted',
  field: 'degreeDates',
  degree: which,
});
const extra = (header: string): ColumnSpec => ({ header, target: 'extra', field: null });

/** The export's headers in file order. Its length is 73 (a test pins it). */
export const ESCRIBE_COLUMNS: readonly ColumnSpec[] = [
  core('DeMolay ID', 'demId'),
  extra('Full Name'),
  core('DeMolay Status', 'diStatus'),
  core('Advisor Status', 'advisorStatus'),
  core('Listed Org No', 'chapterCode'),
  extra('Listed Org'),
  extra('Profile Access'),
  extra('Age (limited profiles)'),
  core('Birth Date', 'birthDate'),
  extra('Prefix'),
  core('First Name', 'firstNameEn'),
  core('Middle Name', 'middleNameEn'),
  core('Last Name', 'lastNameEn'),
  extra('Preferred Name'),
  extra('Primary Chapter Jurisdiction'),
  extra('Primary Chapter'),
  degree('Initiatory Degree', 'initiatory'),
  degree('DeMolay Degree', 'demolay'),
  degree('Proficiency Date', 'proficiency'),
  core('Majority Date', 'majorityOn'),
  extra('First Line Signer ID'),
  extra('First Line Signer Name'),
  core('Preferred Phone', 'phone'),
  extra('Alternate Phone'),
  core('Preferred Email', 'email'),
  extra('Alternate Email'),
  core('Preferred Address 1', 'addressLine'),
  core('Preferred City', 'city'),
  extra('Preferred State'),
  core('Preferred Zip Code', 'postalCode'),
  core('Preferred Country', 'country'),
  extra('Bad Address'),
  extra('Alternate Country'),
  restricted('Parent/guardian 1 Senior Demolay Or Mason', 'parent1Status'),
  restricted('Parent/guardian 1 Name', 'parent1Name'),
  extra('Parent/guardian 1 Email'),
  extra('Parent/guardian 1 Phone'),
  extra('Parent/guardian 1 Address 1'),
  extra('Parent/guardian 1 City'),
  extra('Parent/guardian 1 State'),
  extra('Parent/guardian 1 Zip Code'),
  extra('Parent/guardian 1 Country'),
  restricted('Parent/guardian 2 Senior Demolay Or Mason', 'parent2Status'),
  restricted('Parent/guardian 2 Name', 'parent2Name'),
  extra('Parent/guardian 2 Email'),
  extra('Parent/guardian 2 Phone'),
  extra('Parent/guardian 2 Address 1'),
  extra('Parent/guardian 2 City'),
  extra('Parent/guardian 2 Zip Code'),
  extra('Parent/guardian 2 Country'),
  restricted('Master Mason', 'isMason'),
  restricted('Company Name', 'employerName'),
  restricted('Company Occupation', 'jobTitle'),
  extra('Company Title'),
  extra('Company Phone'),
  extra('Company Website'),
  extra('Company Address 1'),
  restricted('Company City', 'employerCity'),
  extra('Company Zip Code'),
  extra('Company Country'),
  restricted('Spouse Name', 'spouseName'),
  restricted('Spouse Job', 'spouseJob'),
  restricted('Awards', 'awards'),
  restricted('Advisory Council History', 'advisoryCouncilHistory'),
  extra('Masonic Organizations'),
  extra('Organizations Admin'),
  restricted('LCC Courses', 'lccCourses'),
  restricted('DI History', 'diHistory'),
  restricted('Social Networks', 'socialNetworks'),
  restricted('DI Sessions', 'diSessions'),
  core('Positions', 'positions'),
  extra('Dual Chapter'),
  restricted('Children', 'children'),
];

/** Headers the second export ("Full Data", 75 headers) uses instead of the first one's. */
export const HEADER_ALIASES: Readonly<Record<string, string>> = {
  Age: 'Age (limited profiles)',
  'Positions (eScribe)': 'Positions',
  'Date of Birth': 'Birth Date',
  'DeM ID': 'DeMolay ID',
  'Email': 'Preferred Email',
  'Phone': 'Preferred Phone',
};

/** Case, spaces, underscores, hyphens and punctuation do not matter when headers are matched. */
export function normalizeHeader(header: string): string {
  return header
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

const BY_NORMALIZED = new Map<string, ColumnSpec>(
  ESCRIBE_COLUMNS.map((column) => [normalizeHeader(column.header), column]),
);
const ALIASES_BY_NORMALIZED = new Map<string, string>(
  Object.entries(HEADER_ALIASES).map(([alias, header]) => [normalizeHeader(alias), header]),
);

/** The column a file header stands for (directly or through an alias), or null when it has none. */
export function resolveHeader(header: string): ColumnSpec | null {
  const key = normalizeHeader(header);
  const direct = BY_NORMALIZED.get(key);
  if (direct) return direct;
  const aliased = ALIASES_BY_NORMALIZED.get(key);
  return aliased ? (BY_NORMALIZED.get(normalizeHeader(aliased)) ?? null) : null;
}

/** The columns mapped to one field (a field can have several: the three degree dates). */
export function columnsForField(field: CoreField | RestrictedField): ColumnSpec[] {
  return ESCRIBE_COLUMNS.filter((column) => column.field === field);
}
