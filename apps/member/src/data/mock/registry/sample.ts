import { db } from '@/data/store';
import type { DemoSample } from '@/domain';
import { csvCell } from '@/domain/rules/csvRead';
import { isRegistryAdult } from '@/domain/rules/registry';
import { clock } from '@/lib/clock';

import { DEMO_USER_IDS } from '../seed/demoAccounts';

/**
 * A fictional sample file for demo mode, built from the current registry: unchanged rows, a changed
 * position (a role change after apply), a new person, one unmapped code, one unknown chapter code,
 * a minor without parental consent, a duplicate DeM ID, a `left` row and an identity mismatch (a
 * wrong birth date). Only fictional seed people appear in it.
 */

export const SAMPLE_HEADER = [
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

/** Registry references that already have seeded exceptions: never reused for the changed rows. */
const SEEDED_EXCEPTION_REFS = new Set([
  'REG-10659',
  'REG-10544',
  'REG-10587',
  'REG-10702',
  'REG-10607',
  'REG-10441',
]);

function isoYearsAgo(years: number): string {
  const d = clock.now();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

export function buildDemoSample(): DemoSample {
  const demoIds = new Set<string>(Object.values(DEMO_USER_IDS));
  const rows: string[][] = [];
  const line = (cells: Array<string | null>): string[] => cells.map((c) => c ?? '');

  const people = db.list('registryPeople').sort((a, b) => a.id.localeCompare(b.id));
  const candidates = people.filter((p) => {
    const member = db.find('members', (m) => m.demId === p.demId)[0];
    return (
      member &&
      member.private.birthDate &&
      isRegistryAdult(member.private.birthDate, clock.now()) &&
      member.memberType !== 'parent' &&
      db.get('users', member.userId)?.status === 'active' &&
      !demoIds.has(member.userId) &&
      !SEEDED_EXCEPTION_REFS.has(p.externalRef)
    );
  });
  const promote = candidates.find((p) =>
    ['CH_MASTER_COUNCILOR', 'CH_SENIOR_COUNCILOR', 'CH_SECRETARY'].includes(p.positionCode ?? ''),
  );
  const rest = candidates.filter((p) => p !== promote);
  const mismatch = rest[0];
  const left = rest[1];

  for (const person of people) {
    const member = db.find('members', (m) => m.demId === person.demId)[0];
    if (!member) continue;
    let birthDate = member.private.birthDate ?? '';
    let positionCode = person.positionCode;
    let titleEn = person.positionTitleEn;
    let titleBg = person.positionTitleBg;
    let status: string = person.registryStatus;
    if (person === promote) {
      positionCode = 'CH_JUNIOR_COUNCILOR';
      titleEn = 'Junior Councillor';
      titleBg = 'Младши съветник';
    }
    if (person === mismatch) birthDate = isoYearsAgo(30).replace(/-\d\d-\d\d$/, '-01-02');
    if (person === left) status = 'left';
    rows.push(
      line([
        person.externalRef,
        person.demId,
        member.firstName.en,
        member.lastName.en,
        birthDate,
        person.chapterCode,
        positionCode,
        titleEn,
        titleBg,
        person.memberType,
        // A member under 18 needs a parental consent date (the seeded people have one on file).
        isRegistryAdult(birthDate, clock.now()) ? '' : isoYearsAgo(1),
        status,
      ]),
    );
  }

  const fresh = (
    ref: string,
    demId: string,
    first: string,
    last: string,
    birth: string,
    chapter: string,
    code: string,
    consent = '',
  ): string[] =>
    line([ref, demId, first, last, birth, chapter, code, '', '', 'active', consent, 'active']);
  rows.push(
    fresh(
      'REG-90001',
      'DEM-BG-90001',
      'Teodor',
      'Vassilev',
      isoYearsAgo(20),
      'CH-01',
      'CH_ACTIVE_MEMBER',
    ),
    fresh('REG-90002', 'DEM-BG-90002', 'Radoslav', 'Petkanov', isoYearsAgo(19), 'CH-02', 'CH_BARD'),
    fresh(
      'REG-90003',
      'DEM-BG-90003',
      'Lyubomir',
      'Zhelev',
      isoYearsAgo(21),
      'CH-09',
      'CH_ACTIVE_MEMBER',
    ),
    fresh(
      'REG-90004',
      'DEM-BG-90004',
      'Kaloyan',
      'Mihaylov',
      isoYearsAgo(15),
      'CH-01',
      'CH_ACTIVE_MEMBER',
    ),
    fresh(
      'REG-90005',
      'DEM-BG-90001',
      'Teodor',
      'Vassilev',
      isoYearsAgo(20),
      'CH-01',
      'CH_ACTIVE_MEMBER',
    ),
  );

  const csv = [
    SAMPLE_HEADER.join(','),
    ...rows.map((r) => r.map((c) => csvCell(c)).join(',')),
  ].join('\r\n');
  return { filename: 'di-export-sample.csv', csv: `${csv}\r\n` };
}
