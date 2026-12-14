import type {
  ID,
  LocalizedText,
  PositionChange,
  RoleChange,
  SyncCounts,
  SyncError,
  SyncException,
  SyncJobStatus,
} from '@/domain';
import { identityKey } from '@/domain/rules/registry';
import type {
  RegistryChapterCodeRecord,
  RegistryImportRecord,
  RegistryPersonRecord,
  MemberRecord,
  SyncResultRecord,
} from '@/data/store/schema';

import { at, lt, type SeedContext } from './context';
import { POSITIONS, type PositionCode } from './positions';

/**
 * Registry import history (fictional): six past imports of the DI export (five applied or failed,
 * one discarded, none open), their results, the registry chapter codes and the exceptions queue
 * (six open, two resolved, one ignored). No file content is kept: only names of fictional files.
 */

/** Registry chapter codes of the five seeded chapters (CH-07 and VT-01 are absent on purpose). */
export const SEEDED_CHAPTER_CODES: Record<string, ID> = {
  'CH-01': 'ch-1',
  'CH-02': 'ch-2',
  'CH-03': 'ch-3',
  'CH-04': 'ch-4',
  'CH-05': 'ch-5',
};

export const MOCK_REGISTRY_SALT = 'demo-registry-salt';

const NAMES: Record<ID, LocalizedText> = {
  'u-s01': lt('Daniel Iliev', 'Даниел Илиев'),
  'u-s02': lt('Stefan Angelov', 'Стефан Ангелов'),
  'u-s03': lt('Nikola Marinov', 'Никола Маринов'),
  'u-b01': lt('Momchil Dragnev', 'Момчил Драгнев'),
  'u-b03': lt('Petko Karaivanov', 'Петко Караиванов'),
  'u-b04': lt('Iliya Spasov', 'Илия Спасов'),
  'u-p05': lt('Yavor Kanev', 'Явор Кънев'),
};

const nameOf = (userId: ID): LocalizedText => NAMES[userId] ?? lt(userId, userId);

function change(userId: ID, from: PositionCode | null, to: PositionCode | null): PositionChange {
  return {
    userId,
    displayName: nameOf(userId),
    fromCode: from,
    toCode: to,
    fromTitle: from ? POSITIONS[from].title : null,
    toTitle: to ? POSITIONS[to].title : null,
  };
}

interface JobSeed {
  id: ID;
  status: SyncJobStatus;
  /** Fictional file name (no personal names, decision 5). */
  filename: string;
  rowCount: number;
  start: [number, string];
  durationSeconds: number;
  counts: SyncCounts;
  errors: SyncError[];
  positionChanges: PositionChange[];
  roleChanges: RoleChange[];
}

const zero: SyncCounts = { imported: 0, updated: 0, unchanged: 0, deactivated: 0 };

const JOBS: JobSeed[] = [
  {
    id: 'sync-001',
    filename: 'di-export-001.csv',
    rowCount: 33,
    status: 'applied',
    start: [-29, '10:00'],
    durationSeconds: 248,
    counts: { imported: 33, updated: 0, unchanged: 0, deactivated: 0 },
    errors: [],
    positionChanges: [],
    roleChanges: [],
  },
  {
    id: 'sync-002',
    filename: 'di-export-002.csv',
    rowCount: 34,
    status: 'applied',
    start: [-22, '03:00'],
    durationSeconds: 96,
    counts: { imported: 0, updated: 2, unchanged: 31, deactivated: 0 },
    errors: [
      {
        externalRef: 'REG-10690',
        message: lt(
          'The record refers to chapter code VT-01, which is not configured in the portal.',
          'Записът се отнася за обител с код VT-01, която не е настроена в портала.',
        ),
      },
    ],
    positionChanges: [
      change('u-b03', 'CH_MASTER_COUNCILOR', 'NAT_MASTER_COUNCILOR'),
      change('u-b01', 'CH_SENIOR_COUNCILOR', 'CH_MASTER_COUNCILOR'),
    ],
    roleChanges: [
      {
        userId: 'u-b03',
        displayName: nameOf('u-b03'),
        fromRole: 'ch_mc',
        toRole: null,
        scope: null,
        mappingId: null,
      },
    ],
  },
  {
    id: 'sync-003',
    filename: 'di-export-003.csv',
    rowCount: 33,
    status: 'applied',
    start: [-15, '03:00'],
    durationSeconds: 71,
    counts: { imported: 0, updated: 0, unchanged: 33, deactivated: 0 },
    errors: [],
    positionChanges: [],
    roleChanges: [],
  },
  {
    id: 'sync-004',
    filename: 'di-export-004.csv',
    rowCount: 33,
    status: 'failed',
    start: [-8, '03:00'],
    durationSeconds: 31,
    counts: zero,
    errors: [
      {
        externalRef: 'REGISTRY',
        code: 'apply_failed',
        message: lt(
          'The import could not be applied and nothing was changed. Upload the file again.',
          'Импортът не можа да бъде приложен и нищо не е променено. Качете файла отново.',
        ),
      },
    ],
    positionChanges: [],
    roleChanges: [],
  },
  {
    id: 'sync-005',
    filename: 'di-export-005.csv',
    rowCount: 33,
    status: 'discarded',
    start: [-3, '14:20'],
    durationSeconds: 84,
    counts: { imported: 0, updated: 3, unchanged: 30, deactivated: 0 },
    errors: [],
    positionChanges: [
      change('u-s01', 'CH_SENIOR_COUNCILOR', 'CH_MASTER_COUNCILOR'),
      change('u-s02', 'CH_JUNIOR_COUNCILOR', 'CH_SENIOR_COUNCILOR'),
      change('u-s03', 'CH_ACTIVE_MEMBER', 'CH_JUNIOR_COUNCILOR'),
    ],
    roleChanges: [
      {
        userId: 'u-s03',
        displayName: nameOf('u-s03'),
        fromRole: null,
        toRole: 'ch_jc',
        scope: { level: 'chapter', chapterIds: ['ch-1'] },
        mappingId: 'map-ch-junior-councilor',
      },
    ],
  },
  {
    id: 'sync-006',
    filename: 'di-export-006.csv',
    rowCount: 34,
    status: 'applied',
    start: [-1, '03:00'],
    durationSeconds: 102,
    counts: { imported: 0, updated: 2, unchanged: 31, deactivated: 0 },
    errors: [
      {
        externalRef: 'REG-10719',
        message: lt(
          'Record skipped: the parental consent date is missing for a member under 18.',
          'Записът е пропуснат: липсва дата на родителското съгласие за член под 18 години.',
        ),
      },
    ],
    positionChanges: [
      change('u-p05', 'CH_ACTIVE_MEMBER', 'CH_SENIOR_DEACON'),
      change('u-b04', 'CH_ACTIVE_MEMBER', 'NAT_INSPECTOR'),
    ],
    roleChanges: [],
  },
];

/** When the most recent seeded synchronisation finished (imported-position timestamps). */
export function lastSeededSyncFinishedAt(ctx: SeedContext): string {
  const last = JOBS[JOBS.length - 1];
  if (!last) return ctx.now.toISOString();
  return new Date(
    Date.parse(at(ctx, last.start[0], last.start[1])) + last.durationSeconds * 1000,
  ).toISOString();
}

/** Finish time of a seeded job (used by other seed modules for consistent history). */
export function seededJobFinishedAt(ctx: SeedContext, jobId: ID): string {
  const job = JOBS.find((j) => j.id === jobId);
  if (!job) return ctx.now.toISOString();
  return new Date(
    Date.parse(at(ctx, job.start[0], job.start[1])) + job.durationSeconds * 1000,
  ).toISOString();
}

export interface SyncSeed {
  imports: RegistryImportRecord[];
  results: SyncResultRecord[];
  exceptions: SyncException[];
}

/** A stable fictional "hash" for a seeded file (the real file is never kept). */
const seededSha = (id: ID): string => {
  const hex = Array.from(id)
    .map((c) => c.charCodeAt(0).toString(16).padStart(2, '0'))
    .join('');
  return hex.padEnd(64, '0').slice(0, 64);
};

export function seedSync(ctx: SeedContext): SyncSeed {
  const imports: RegistryImportRecord[] = JOBS.map((j) => {
    const uploadedAt = at(ctx, j.start[0], j.start[1]);
    const finishedAt = new Date(Date.parse(uploadedAt) + j.durationSeconds * 1000).toISOString();
    return {
      id: j.id,
      filename: j.filename,
      sha256: seededSha(j.id),
      status: j.status,
      rowCount: j.rowCount,
      uploadedBy: 'u-admin',
      uploadedAt,
      appliedAt: j.status === 'applied' ? finishedAt : null,
      counts: j.counts,
      planHash: null,
      purgeAt: null,
    };
  });
  const results: SyncResultRecord[] = JOBS.filter(
    (j) => j.status === 'applied' || j.status === 'failed',
  ).map((j) => ({
    id: j.id,
    jobId: j.id,
    counts: j.counts,
    errors: j.errors,
    positionChanges: j.positionChanges,
    roleChanges: j.roleChanges,
  }));

  const created = (jobId: ID, minutes: number): string =>
    new Date(Date.parse(seededJobFinishedAt(ctx, jobId)) - minutes * 60_000).toISOString();

  const exceptions: SyncException[] = [
    {
      id: 'exc-inspector-unmapped',
      jobId: 'sync-006',
      kind: 'unmapped_position',
      externalRef: 'REG-10659',
      details: lt(
        'The position “National Inspector” (NAT_INSPECTOR) held by Iliya Spasov has no active mapping rule. He keeps basic member access until a rule exists.',
        'Длъжността „Национален инспектор“ (NAT_INSPECTOR) на Илия Спасов няма активно правило за съответствие. Той запазва основен достъп на член, докато не бъде създадено правило.',
      ),
      status: 'open',
      resolution: null,
      createdAt: created('sync-006', 1),
    },
    {
      id: 'exc-deacon-unmapped',
      jobId: 'sync-006',
      kind: 'unmapped_position',
      externalRef: 'REG-10544',
      details: lt(
        'The position “Senior Deacon” (CH_SENIOR_DEACON) held by Yavor Kanev has no active mapping rule. He keeps basic member access until a rule exists.',
        'Длъжността „Старши дякон“ (CH_SENIOR_DEACON) на Явор Кънев няма активно правило за съответствие. Той запазва основен достъп на член, докато не бъде създадено правило.',
      ),
      status: 'open',
      resolution: null,
      createdAt: created('sync-006', 1),
    },
    {
      id: 'exc-duplicate-plovdiv',
      jobId: 'sync-006',
      kind: 'duplicate_member',
      externalRef: 'REG-10587',
      details: lt(
        'Registry records REG-10587 and REG-10588 have the same name and date of birth (Plovdiv). Check whether they are the same person before importing them.',
        'Записите REG-10587 и REG-10588 в регистъра имат едно и също име и дата на раждане (Пловдив). Проверете дали става дума за един и същ човек, преди да ги импортирате.',
      ),
      status: 'open',
      resolution: null,
      createdAt: created('sync-006', 1),
    },
    {
      id: 'exc-unknown-chapter-ch07',
      jobId: 'sync-006',
      kind: 'unknown_chapter',
      externalRef: 'REG-10702',
      details: lt(
        'Record REG-10702 refers to chapter code CH-07, which is not configured in the portal.',
        'Записът REG-10702 се отнася за обител с код CH-07, която не е настроена в портала.',
      ),
      status: 'open',
      resolution: null,
      createdAt: created('sync-006', 1),
    },
    {
      id: 'exc-conflict-home-chapter',
      jobId: 'sync-006',
      kind: 'conflict',
      externalRef: 'REG-10607',
      details: lt(
        'The home chapter of Denis Stanev differs: the registry says Burgas, the portal says Varna. Choose which value to keep.',
        'Обителта на Денис Станев се различава: в регистъра е Бургас, а в портала – Варна. Изберете коя стойност да остане.',
      ),
      status: 'open',
      resolution: null,
      createdAt: created('sync-006', 1),
    },
    {
      id: 'exc-unknown-chapter-vt01',
      jobId: 'sync-002',
      kind: 'unknown_chapter',
      externalRef: 'REG-10690',
      details: lt(
        'Record REG-10690 refers to chapter code VT-01, which is not configured in the portal.',
        'Записът REG-10690 се отнася за обител с код VT-01, която не е настроена в портала.',
      ),
      status: 'resolved',
      resolution: {
        action: 'assign_chapter',
        note: 'VT-01 is the registry code of the Veliko Tarnovo chapter; linked it to Tsarevgrad Tarnov.',
        resolvedBy: 'u-admin',
        resolvedAt: at(ctx, -21, '10:15'),
        mappingId: null,
      },
      createdAt: created('sync-002', 1),
    },
    {
      id: 'exc-nmc-unmapped',
      jobId: 'sync-002',
      kind: 'unmapped_position',
      externalRef: 'REG-10655',
      details: lt(
        'The position “National Master Councilor” (NAT_MASTER_COUNCILOR) held by Petko Karaivanov has no active mapping rule.',
        'Длъжността „Национален съветник“ (NAT_MASTER_COUNCILOR) на Петко Караиванов няма активно правило за съответствие.',
      ),
      status: 'resolved',
      resolution: {
        action: 'map_position',
        note: 'Created a mapping to National Officer for the National Master Councilor.',
        resolvedBy: 'u-admin',
        resolvedAt: at(ctx, -21, '10:40'),
        mappingId: 'map-nat-master-councilor',
      },
      createdAt: created('sync-002', 1),
    },
    {
      id: 'exc-duplicate-twins',
      jobId: 'sync-002',
      kind: 'duplicate_member',
      externalRef: 'REG-10445',
      details: lt(
        'Registry records REG-10445 and REG-10446 have the same surname and date of birth (Sofia).',
        'Записите REG-10445 и REG-10446 в регистъра имат една и съща фамилия и дата на раждане (София).',
      ),
      status: 'ignored',
      resolution: {
        action: 'manual',
        note: 'Different people — twin brothers with the same date of birth. Both records are correct.',
        resolvedBy: 'u-admin',
        resolvedAt: at(ctx, -20, '09:30'),
        mappingId: null,
      },
      createdAt: created('sync-002', 1),
    },
  ];

  exceptions.splice(5, 0, {
    id: 'exc-identity-mismatch',
    jobId: 'sync-006',
    kind: 'identity_mismatch',
    externalRef: 'REG-10441',
    details: lt(
      'Registry record REG-10441 does not match the member record for its DeM ID (date of birth or surname differ). No role was changed.',
      'Записът REG-10441 от регистъра не съвпада с данните на члена за неговия DeM ID (датата на раждане или фамилията се различават). Не е променена роля.',
    ),
    status: 'open',
    resolution: null,
    createdAt: created('sync-006', 1),
  });

  return { imports, results, exceptions };
}

/** Registry chapter codes (CH-01 to CH-05). */
export function seedChapterCodes(ctx: SeedContext): RegistryChapterCodeRecord[] {
  return Object.entries(SEEDED_CHAPTER_CODES).map(([code, chapterId]) => ({
    id: code,
    code,
    chapterId,
    createdAt: at(ctx, -30, '09:00'),
  }));
}

/** Registry people: one per seeded member that has a DeM ID (the DI export as last applied). */
export function seedRegistryPeople(
  ctx: SeedContext,
  members: readonly MemberRecord[],
  salt: string = MOCK_REGISTRY_SALT,
): RegistryPersonRecord[] {
  const codeOfChapter = Object.fromEntries(
    Object.entries(SEEDED_CHAPTER_CODES).map(([code, chapterId]) => [chapterId, code]),
  );
  const updatedAt = lastSeededSyncFinishedAt(ctx);
  const people: RegistryPersonRecord[] = [];
  for (const member of members) {
    if (!member.demId || member.memberType === 'parent') continue;
    const position = member.importedPosition;
    people.push({
      id: member.demId,
      demId: member.demId,
      externalRef: position?.externalId ?? `REG-${member.demId.replace(/\D/g, '')}`,
      chapterCode: codeOfChapter[member.chapterId] ?? 'CH-01',
      positionCode: position?.code ?? null,
      positionTitleEn: position?.title.en ?? null,
      positionTitleBg: position?.title.bg ?? null,
      memberType:
        member.memberType === 'senior' || member.memberType === 'advisor'
          ? member.memberType
          : 'active',
      registryStatus: 'active',
      identityKey: identityKey(
        member.demId,
        member.private.birthDate ?? '',
        member.lastName.en,
        salt,
      ),
      updatedAt,
    });
  }
  return people.sort((a, b) => a.id.localeCompare(b.id));
}
