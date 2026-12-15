import { toCsv } from '@/domain/rules/csvWrite';

/** Columns of the registry file, in the order of the template. */
export const REGISTRY_COLUMNS = [
  'external_ref',
  'dem_id',
  'first_name',
  'last_name',
  'birth_date',
  'chapter_code',
  'position_code',
  'position_title_en',
  'position_title_bg',
  'member_type',
  'parental_consent_date',
  'registry_status',
] as const;

export const TEMPLATE_FILENAME = 'registry-import-template.csv';

/** Header row plus two fictional example rows (no real person). */
const EXAMPLES: string[][] = [
  [
    'REG-00001',
    'DEM-EXAMPLE-1',
    'Example',
    'Member',
    '2005-03-14',
    'CH-01',
    'CH_ACTIVE_MEMBER',
    'Active Member',
    'Действащ член',
    'active',
    '',
    'active',
  ],
  [
    'REG-00002',
    'DEM-EXAMPLE-2',
    'Sample',
    'Officer',
    '14.09.2002',
    'CH-02',
    'CH_SENIOR_COUNCILOR',
    'Senior Councilor',
    'Старши съветник',
    'active',
    '',
    'active',
  ],
];

export function buildTemplateCsv(): string {
  return `${toCsv([[...REGISTRY_COLUMNS], ...EXAMPLES.map((row) => [...row])])}\r\n`;
}
