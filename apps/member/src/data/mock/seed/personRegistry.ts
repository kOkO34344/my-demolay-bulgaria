import type { Invitation, ISODate, LocalizedText } from '@/domain';
import type { PersonMemberType, PersonPosition, WaveNumber } from '@/domain/types/people';
import type {
  MemberRecord,
  PersonRecordRow,
  PersonRestrictedRow,
  RolloutWaveRow,
  EnrichmentRecord,
} from '@/data/store/schema';
import { toSofiaDateKey } from '@/i18n/format';

import { DEMO_USER_IDS } from './demoAccounts';
import { ago, at, lt, type SeedContext } from './context';

/**
 * The registry of people (M2d): about thirty **fictional** pre-loaded people so that every state
 * can be shown. DeM IDs run from 990001, emails are at `example.test`, phones are
 * `+359 000 000 xxx`, names come from a fixed invented list. Nothing here is a real person:
 * `noRealData.test.ts` scans this folder.
 *
 * States shown: unclaimed adults in each wave, an unclaimed minor of 13 and one of 15, an active
 * aged 21, one turning 21 tomorrow, an advisor at large, a person with no email, people with no
 * birth date (the "18 actives" case), a claimed person, a pending minor (`minor_waiting`), a `lost`
 * claim, an invited person, one with a full restricted record, one with ledger data, an at-large
 * and a national-staff person. Seeds are pure functions of the seed time.
 */

export const DEMO_CLAIM_TOKENS = {
  /** An adult with a birth date on file: claims in one pass and opens at once. */
  adult: 'c1a10000000000000000000000000001',
  /** An active member with no birth date: gives it at sign-up. */
  noBirthDate: 'c1a10000000000000000000000000002',
  /** A person of 15: needs a parent email, ends pending. */
  minor15: 'c1a10000000000000000000000000003',
  /** A person of 13: a parent gives the consents. */
  minor13: 'c1a10000000000000000000000000004',
} as const;

/** Fixed list of invented names (English, Bulgarian). */
const NAMES: ReadonlyArray<[string, string, string, string]> = [
  ['Asen', 'Popov', 'Асен', 'Попов'],
  ['Boris', 'Dimitrov', 'Борис', 'Димитров'],
  ['Viktor', 'Kolev', 'Виктор', 'Колев'],
  ['Georgi', 'Stoyanov', 'Георги', 'Стоянов'],
  ['Dragan', 'Mihaylov', 'Драган', 'Михайлов'],
  ['Emil', 'Tonev', 'Емил', 'Тонев'],
  ['Zlatan', 'Petkov', 'Златан', 'Петков'],
  ['Ivaylo', 'Raykov', 'Ивайло', 'Райков'],
  ['Kamen', 'Nikolov', 'Камен', 'Николов'],
  ['Lyuben', 'Atanasov', 'Любен', 'Атанасов'],
  ['Milen', 'Borisov', 'Милен', 'Борисов'],
  ['Nikolay', 'Yankov', 'Николай', 'Янков'],
  ['Orlin', 'Hadzhiev', 'Орлин', 'Хаджиев'],
  ['Plamen', 'Velev', 'Пламен', 'Велев'],
  ['Radoslav', 'Kostov', 'Радослав', 'Костов'],
  ['Svetoslav', 'Genov', 'Светослав', 'Генов'],
  ['Todor', 'Marinov', 'Тодор', 'Маринов'],
  ['Ustin', 'Vasilev', 'Устин', 'Василев'],
  ['Filip', 'Andreev', 'Филип', 'Андреев'],
  ['Hristo', 'Zahariev', 'Христо', 'Захариев'],
  ['Tsvetan', 'Lazarov', 'Цветан', 'Лазаров'],
  ['Chavdar', 'Mladenov', 'Чавдар', 'Младенов'],
  ['Shteryu', 'Danailov', 'Щерю', 'Данаилов'],
  ['Yavor', 'Peychev', 'Явор', 'Пейчев'],
  ['Anton', 'Rusev', 'Антон', 'Русев'],
  ['Bozhidar', 'Slavov', 'Божидар', 'Славов'],
  ['Valentin', 'Iordanov', 'Валентин', 'Йорданов'],
  ['Gavril', 'Enchev', 'Гаврил', 'Енчев'],
  ['Damyan', 'Ganev', 'Дамян', 'Ганев'],
  ['Evgeni', 'Furnadzhiev', 'Евгени', 'Фурнаджиев'],
];

interface Spec {
  /** Index into NAMES (also the DeM ID offset). */
  n: number;
  chapterId: string;
  chapterCode: string;
  type: PersonMemberType;
  /** Years old at seed time, plus days past the birthday; `null` = no birth date on file. */
  age: number | null;
  extraDays?: number;
  /** A birth date relative to the Sofia day (21st birthday tomorrow). */
  turns21InDays?: number;
  email: boolean;
  wave: WaveNumber | null;
  positions?: PersonPosition[];
  phone?: boolean;
  /** `invited` demo token. */
  token?: string;
  claimedBy?: string;
  lost?: boolean;
  fullRestricted?: boolean;
  ledger?: boolean;
  source?: PersonRecordRow['source'];
}

const CH = {
  sofia: ['ch-1', '066033'],
  plovdiv: ['ch-2', '066037'],
  varna: ['ch-3', '066039'],
  burgas: ['ch-4', '066036'],
  tarnovo: ['ch-5', '066038'],
  atLarge: ['ch-national-at-large', '066999'],
  priory: ['ch-national-priory', '066998'],
  staff: ['ch-national-staff', '066000'],
} as const;

const mc = (code: string): PersonPosition[] => [
  { code: 'CH_MASTER_COUNCILOR', title: 'Master Councilor', chapterCode: code },
];

const SPECS: Spec[] = [
  // Wave 1: advisors and administrators.
  {
    n: 0,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'advisor',
    age: 46,
    email: true,
    wave: 1,
    fullRestricted: true,
    positions: [{ title: 'Chapter Advisor', chapterCode: CH.sofia[1] }],
  },
  {
    n: 1,
    chapterId: CH.plovdiv[0],
    chapterCode: CH.plovdiv[1],
    type: 'advisor',
    age: 51,
    email: true,
    wave: 1,
    ledger: true,
  },
  {
    n: 2,
    chapterId: CH.priory[0],
    chapterCode: CH.priory[1],
    type: 'advisor',
    age: 58,
    email: true,
    wave: 1,
    positions: [{ title: 'Priory Councilor' }],
  },
  {
    n: 3,
    chapterId: CH.staff[0],
    chapterCode: CH.staff[1],
    type: 'senior',
    age: 34,
    email: true,
    wave: 1,
    positions: [{ title: 'Jurisdiction Secretary' }],
  },
  // Wave 1: invited (a demo claim link each; the wave is open).
  {
    n: 4,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'active',
    age: 19,
    extraDays: 30,
    email: true,
    wave: 1,
    token: DEMO_CLAIM_TOKENS.adult,
  },
  {
    n: 5,
    chapterId: CH.varna[0],
    chapterCode: CH.varna[1],
    type: 'active',
    age: null,
    email: true,
    wave: 1,
    token: DEMO_CLAIM_TOKENS.noBirthDate,
  },
  {
    n: 6,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'active',
    age: 15,
    extraDays: 20,
    email: true,
    wave: 1,
    token: DEMO_CLAIM_TOKENS.minor15,
  },
  {
    n: 7,
    chapterId: CH.burgas[0],
    chapterCode: CH.burgas[1],
    type: 'active',
    age: 13,
    extraDays: 40,
    email: true,
    wave: 1,
    token: DEMO_CLAIM_TOKENS.minor13,
  },
  // Wave 2: Master Councilors.
  {
    n: 8,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'active',
    age: 18,
    extraDays: 80,
    email: true,
    wave: 2,
    positions: mc(CH.sofia[1]),
  },
  {
    n: 9,
    chapterId: CH.plovdiv[0],
    chapterCode: CH.plovdiv[1],
    type: 'active',
    age: 17,
    extraDays: 12,
    email: true,
    wave: 2,
    positions: mc(CH.plovdiv[1]),
  },
  {
    n: 10,
    chapterId: CH.tarnovo[0],
    chapterCode: CH.tarnovo[1],
    type: 'active',
    age: 19,
    extraDays: 200,
    email: true,
    wave: 2,
    positions: mc(CH.tarnovo[1]),
  },
  // Wave 3: actives and seniors.
  {
    n: 11,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'active',
    age: 16,
    extraDays: 100,
    email: true,
    wave: 3,
  },
  {
    n: 12,
    chapterId: CH.plovdiv[0],
    chapterCode: CH.plovdiv[1],
    type: 'active',
    age: 14,
    extraDays: 5,
    email: true,
    wave: 3,
  },
  {
    n: 13,
    chapterId: CH.varna[0],
    chapterCode: CH.varna[1],
    type: 'active',
    age: 17,
    extraDays: 60,
    email: true,
    wave: 3,
  },
  {
    n: 14,
    chapterId: CH.burgas[0],
    chapterCode: CH.burgas[1],
    type: 'active',
    age: 20,
    extraDays: 140,
    email: true,
    wave: 3,
  },
  {
    n: 15,
    chapterId: CH.tarnovo[0],
    chapterCode: CH.tarnovo[1],
    type: 'active',
    age: 15,
    extraDays: 220,
    email: true,
    wave: 3,
  },
  // An active member aged 21 (the job moves him to senior) and one who turns 21 tomorrow.
  {
    n: 16,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'active',
    age: 21,
    extraDays: 40,
    email: true,
    wave: 3,
  },
  {
    n: 17,
    chapterId: CH.varna[0],
    chapterCode: CH.varna[1],
    type: 'active',
    turns21InDays: 1,
    age: null,
    email: true,
    wave: 3,
  },
  {
    n: 18,
    chapterId: CH.plovdiv[0],
    chapterCode: CH.plovdiv[1],
    type: 'senior',
    age: 24,
    extraDays: 10,
    email: true,
    wave: 3,
  },
  {
    n: 19,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'senior',
    age: 27,
    extraDays: 90,
    email: true,
    wave: 3,
  },
  // No email; no birth date (the "18 actives" case).
  {
    n: 20,
    chapterId: CH.tarnovo[0],
    chapterCode: CH.tarnovo[1],
    type: 'active',
    age: 16,
    extraDays: 33,
    email: false,
    wave: 3,
  },
  {
    n: 21,
    chapterId: CH.burgas[0],
    chapterCode: CH.burgas[1],
    type: 'active',
    age: null,
    email: true,
    wave: 3,
  },
  {
    n: 22,
    chapterId: CH.varna[0],
    chapterCode: CH.varna[1],
    type: 'active',
    age: null,
    email: false,
    wave: null,
  },
  // At large and national staff; ledger-only (no DeM ID yet).
  {
    n: 23,
    chapterId: CH.atLarge[0],
    chapterCode: CH.atLarge[1],
    type: 'advisor',
    age: 52,
    email: true,
    wave: 3,
  },
  {
    n: 24,
    chapterId: CH.staff[0],
    chapterCode: CH.staff[1],
    type: 'advisor',
    age: 41,
    email: true,
    wave: 1,
    positions: [{ title: 'Jurisdiction Treasurer' }],
  },
  {
    n: 25,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'senior',
    age: 31,
    email: true,
    wave: null,
    ledger: true,
    source: 'ledger',
  },
  // Claimed, pending minor, lost.
  {
    n: 26,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'active',
    age: null,
    email: true,
    wave: 3,
    claimedBy: 'u-s04',
  },
  {
    n: 27,
    chapterId: CH.sofia[0],
    chapterCode: CH.sofia[1],
    type: 'active',
    age: null,
    email: true,
    wave: 3,
    claimedBy: 'u-s11',
  },
  {
    n: 28,
    chapterId: CH.plovdiv[0],
    chapterCode: CH.plovdiv[1],
    type: 'active',
    age: 16,
    extraDays: 70,
    email: true,
    wave: 3,
    lost: true,
  },
  {
    n: 29,
    chapterId: CH.burgas[0],
    chapterCode: CH.burgas[1],
    type: 'active',
    age: 18,
    extraDays: 9,
    email: true,
    wave: 3,
  },
];

function birthDateFor(ctx: SeedContext, spec: Spec): ISODate | null {
  if (spec.turns21InDays !== undefined) {
    const day = toSofiaDateKey(new Date(ctx.now.getTime() + spec.turns21InDays * 86_400_000));
    const [y, m, d] = day.split('-') as [string, string, string];
    return `${Number(y) - 21}-${m}-${d}`;
  }
  if (spec.age === null) return null;
  const now = new Date(ctx.now.getTime());
  now.setUTCFullYear(now.getUTCFullYear() - spec.age);
  return toSofiaDateKey(new Date(now.getTime() - (spec.extraDays ?? 0) * 86_400_000));
}

export interface PersonRegistrySeed {
  people: PersonRecordRow[];
  restricted: PersonRestrictedRow[];
  waves: RolloutWaveRow[];
  invitations: Invitation[];
  /** One invented answer set, for the member of the first claimed person. */
  enrichment: EnrichmentRecord[];
}

const WAVE_LABELS: Record<WaveNumber, LocalizedText> = {
  1: lt('Advisors and administrators', 'Съветници и администратори'),
  2: lt('Master Councilors', 'Главни съветници'),
  3: lt('Active members and seniors', 'Действащи членове и старши'),
};

/** Builds the fictional registry. `members` lets claimed people mirror the accounts they point to. */
export function seedPersonRegistry(
  ctx: SeedContext,
  members: Record<string, MemberRecord>,
): PersonRegistrySeed {
  const people: PersonRecordRow[] = [];
  const restricted: PersonRestrictedRow[] = [];
  const invitations: Invitation[] = [];
  const createdAt = ago(ctx, { days: 30 });

  SPECS.forEach((spec, index) => {
    const [enFirst, enLast, bgFirst, bgLast] = NAMES[spec.n] as [string, string, string, string];
    const claimedMember = spec.claimedBy ? members[spec.claimedBy] : undefined;
    const noDemId = spec.source === 'ledger';
    const demId = noDemId ? null : String(990001 + spec.n);
    const id = `pr-${String(index + 1).padStart(3, '0')}`;
    const email = `${enFirst.toLowerCase()}.${enLast.toLowerCase()}@example.test`;
    const row: PersonRecordRow = {
      id,
      demId,
      importKey: demId ?? `ledger-row-${spec.n}`,
      firstNameEn: claimedMember?.firstName.en ?? enFirst,
      middleNameEn: null,
      lastNameEn: claimedMember?.lastName.en ?? enLast,
      // The first name in Cyrillic is the pair's third entry; a name with no Bulgarian form stays empty.
      firstNameBg: claimedMember?.firstName.bg ?? bgFirst,
      middleNameBg: null,
      lastNameBg: claimedMember?.lastName.bg ?? bgLast,
      memberType: spec.type,
      diStatus:
        spec.type === 'advisor' ? 'Advisor' : spec.type === 'senior' ? 'Senior DeMolay' : 'Active',
      advisorStatus: spec.type === 'advisor' ? 'Active advisor' : null,
      chapterId: claimedMember?.chapterId ?? spec.chapterId,
      chapterCode: spec.chapterCode,
      majorityOn: null,
      birthDate: birthDateFor(ctx, spec),
      birthDateSelfDeclared: false,
      email: spec.email ? email : null,
      phone: spec.phone === false ? null : `+359 000 000 ${String(300 + spec.n).padStart(3, '0')}`,
      addressLine: `ул. „Примерна“ ${spec.n + 1} (fictional)`,
      city: 'Exampleville',
      postalCode: '1000',
      country: 'Bulgaria',
      positions: spec.positions ?? [],
      rolloutWave: spec.wave,
      waveAssignedBy: spec.wave ? DEMO_USER_IDS.sysadmin : null,
      claimedUserId: spec.claimedBy ?? (spec.lost ? 'u-lost-demo' : null),
      claimedAt: spec.claimedBy || spec.lost ? ago(ctx, { days: 10 }) : null,
      claimSentAt: spec.token ? ago(ctx, { days: 3 }) : null,
      claimSendCount: spec.token ? 1 : 0,
      source: spec.source ?? 'di_csv',
      ledgerMatched: !!spec.ledger,
      corrections: null,
      claimStep: 'confirm',
      isFictional: true,
      createdAt,
      updatedAt: createdAt,
    };
    // A claimed person's contact data lives on the account.
    if (claimedMember) {
      row.birthDate = null;
      row.email = null;
      row.phone = null;
      row.addressLine = null;
    }
    people.push(row);

    if (spec.fullRestricted) {
      restricted.push({
        id,
        personId: id,
        beliefAnswer: 'No answer',
        isMason: true,
        sponsorNames: ['Sponsor Example'],
        sponsorLodge: 'Lodge Example No. 1',
        sponsorLodgeTown: 'Exampleville',
        parent1Name: 'Parent Example',
        parent1Status: 'mason',
        parent2Name: 'Guardian Example',
        parent2Status: 'neither',
        employerName: 'Example Works Ltd.',
        jobTitle: 'Example engineer',
        employerCity: 'Exampleville',
        spouseName: 'Spouse Example',
        spouseJob: 'Example teacher',
        children: [{ name: 'Child Example', birthYear: 2015 }],
        degreeDates: [
          { degree: 'initiatory', on: '2012-03-01' },
          { degree: 'demolay', on: '2012-05-01' },
        ],
        awards: [{ name: 'Example Award', on: '2014-06-01' }],
        advisoryCouncilHistory: ['Example Advisory Council 2020'],
        diHistory: ['Example DI event 2019'],
        lccCourses: ['Example LCC course'],
        diSessions: ['Example session 2021'],
        socialNetworks: [{ network: 'Example', handle: '@example' }],
        ledgerImport: null,
        extraColumns: { 'Preferred Name': 'Example' },
      });
    } else if (spec.ledger) {
      restricted.push({
        id,
        personId: id,
        beliefAnswer: null,
        isMason: null,
        sponsorNames: [],
        sponsorLodge: 'Lodge Example No. 2',
        sponsorLodgeTown: 'Exampleville',
        parent1Name: null,
        parent1Status: null,
        parent2Name: null,
        parent2Status: null,
        employerName: null,
        jobTitle: null,
        employerCity: null,
        spouseName: null,
        spouseJob: null,
        children: [],
        degreeDates: [],
        awards: [],
        advisoryCouncilHistory: [],
        diHistory: [],
        lccCourses: [],
        diSessions: [],
        socialNetworks: [],
        ledgerImport: {
          version: 1,
          sheet: 'DM26',
          row: spec.n,
          key: { demId },
          oldDebtMinor: 0,
          years: { '2026': { months: { '01': 1000 }, paidMinor: 1000, dueMinor: 0 } },
        },
        extraColumns: {},
      });
    }

    if (spec.token) {
      const adult = (row.birthDate ?? '') === '' || spec.age === null || spec.age >= 18;
      invitations.push({
        id: `inv-claim-${index + 1}`,
        token: spec.token,
        kind: 'claim',
        personId: id,
        childUserId: null,
        email: row.email ?? email,
        firstName: row.firstNameEn,
        lastName: row.lastNameEn,
        memberType: spec.type,
        chapterId: row.chapterId,
        demId,
        childDemId: null,
        invitedBy: DEMO_USER_IDS.sysadmin,
        preApproved: adult,
        createdAt: ago(ctx, { days: 3 }),
        expiresAt: at(ctx, 27, '18:00'),
        status: 'pending',
        acceptedAt: null,
        acceptedUserId: null,
        revokedAt: null,
      });
    }
  });

  const waves: RolloutWaveRow[] = ([1, 2, 3] as const).map((wave) => ({
    id: String(wave),
    wave,
    label: WAVE_LABELS[wave],
    opensOn: null,
    // Wave 1 is open: the demo claim links above belong to it.
    status: wave === 1 ? 'open' : 'planned',
    openedAt: wave === 1 ? ago(ctx, { days: 3 }) : null,
  }));

  const enrichment: EnrichmentRecord[] = [
    {
      id: 'u-s04',
      userId: 'u-s04',
      interestsText:
        'Invented answer: I like board games, short hikes near Exampleville and learning to cook new dishes.',
      studyWorkField: 'Invented answer: studying software engineering at Example University.',
      skillsToDevelop:
        'Invented answer: public speaking and leading a small team through a project from start to end.',
      preferredEventType: null,
      socialMedia: [{ network: 'Example', handle: '@example.user' }],
      completedAt: ago(ctx, { days: 9 }),
      skippedAt: null,
      updatedAt: ago(ctx, { days: 9 }),
    },
  ];

  return { people, restricted, waves, invitations, enrichment };
}
