import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type {
  AccountStatus,
  MemberType,
  Permission,
  Role,
  Scope,
  SpecialAssignment,
  Subject,
} from '@/domain';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** The fixed clock of fixtures and the golden corpus (2026-06-01). */
export const CLOCK_ISO = '2026-06-01T00:00:00.000Z';
export const CLOCK = new Date(CLOCK_ISO);

export const CHAPTER_KEYS = ['ch-1', 'ch-2', 'ch-3', 'ch-4', 'ch-5'] as const;
export type ChapterKey = (typeof CHAPTER_KEYS)[number];

/** Fixed chapter uuids (ch-1..ch-5 map to the slugs below). */
export const CHAPTER_ID: Record<ChapterKey, string> = {
  'ch-1': 'c0a00000-0000-4000-8000-000000000001',
  'ch-2': 'c0a00000-0000-4000-8000-000000000002',
  'ch-3': 'c0a00000-0000-4000-8000-000000000003',
  'ch-4': 'c0a00000-0000-4000-8000-000000000004',
  'ch-5': 'c0a00000-0000-4000-8000-000000000005',
};

/** tests.uid(p) = md5('dm:' || p)::uuid */
export function uid(key: string): string {
  const h = createHash('md5').update(`dm:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export const md5 = (text: string): string => createHash('md5').update(text).digest('hex');

/** SQL string literal. */
export const q = (value: string | null): string =>
  value === null ? 'null' : `'${value.replace(/'/g, "''")}'`;
export const qb = (value: boolean): string => (value ? 'true' : 'false');
export const qa = (ids: readonly string[]): string =>
  `array[${ids.map((i) => `'${i}'`).join(', ')}]::uuid[]`;

export interface RoleDef {
  role: Role;
  scope: 'chapter' | 'multi_chapter' | 'national' | 'system';
  chapters?: ChapterKey[];
  source: 'mapping' | 'manual';
}
export interface SpecialDef {
  permission: Permission;
  scope: 'chapter' | 'multi_chapter' | 'national' | 'system';
  chapters?: ChapterKey[];
  startsAt: string;
  endsAt: string;
  revokedAt?: string | null;
}
export interface SubjectDef {
  key: string;
  memberType: MemberType;
  status: AccountStatus;
  home: ChapterKey;
  roles: RoleDef[];
  specials: SpecialDef[];
  /** Keys of the subjects this one is linked to as a parent. */
  linkedTo: string[];
  /** Instants to evaluate at (default: the fixed clock). */
  ats: string[];
}

export function scopeOf(def: Pick<RoleDef, 'scope' | 'chapters'>): Scope {
  return def.scope === 'chapter' || def.scope === 'multi_chapter'
    ? { level: def.scope, chapterIds: (def.chapters ?? []).map((c) => CHAPTER_ID[c]) }
    : { level: def.scope };
}

export function toSubject(def: SubjectDef, prefix: string): Subject {
  const userId = uid(prefix + def.key);
  const specialAssignments: SpecialAssignment[] = def.specials.map((s, i) => ({
    id: uid(`${prefix}${def.key}:sa:${i}`),
    userId,
    permission: s.permission,
    scope: scopeOf(s),
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    reason: 'fixture',
    approverId: userId,
    createdBy: userId,
    createdAt: s.startsAt,
    revokedAt: s.revokedAt ?? null,
    revokedBy: s.revokedAt ? userId : null,
    revokeReason: null,
  }));
  return {
    userId,
    memberType: def.memberType,
    accountStatus: def.status,
    homeChapterId: CHAPTER_ID[def.home],
    linkedMemberIds: def.linkedTo.map((k) => uid(prefix + k)),
    roles: def.roles.map((r) => ({ role: r.role, scope: scopeOf(r) })),
    specialAssignments,
  };
}

// ---- personas ---------------------------------------------------------------------------------
export interface PersonaSpecial {
  permission: Permission;
  scope: 'chapter' | 'multi_chapter' | 'national' | 'system';
  chapters?: ChapterKey[];
  state: 'active' | 'scheduled' | 'expired' | 'revoked';
}
export interface PersonaRole {
  role: Role;
  scope: 'chapter' | 'multi_chapter' | 'national' | 'system';
  chapters?: ChapterKey[];
  source: 'mapping' | 'manual';
}
export interface Persona {
  key: string;
  inMock: boolean;
  memberType: MemberType;
  chapter: ChapterKey;
  status: AccountStatus;
  birthDate: string;
  names: { firstEn: string; firstBg: string; lastEn: string; lastBg: string };
  roles: PersonaRole[];
  specials: PersonaSpecial[];
  linkedTo?: string[];
  showInDirectory?: boolean;
  allowMessages?: boolean;
}

export function loadPersonas(): Persona[] {
  const file = path.join(ROOT, 'fixtures', 'personas.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { personas: Persona[] }).personas;
}

/** Special-assignment windows of the persona fixtures, relative to the fixed clock. */
export const SPECIAL_WINDOWS: Record<
  PersonaSpecial['state'],
  { startsAt: string; endsAt: string; revokedAt: string | null }
> = {
  active: {
    startsAt: '2026-05-20T00:00:00.000Z',
    endsAt: '2026-06-30T00:00:00.000Z',
    revokedAt: null,
  },
  scheduled: {
    startsAt: '2026-07-01T00:00:00.000Z',
    endsAt: '2026-08-01T00:00:00.000Z',
    revokedAt: null,
  },
  expired: {
    startsAt: '2026-04-01T00:00:00.000Z',
    endsAt: '2026-05-01T00:00:00.000Z',
    revokedAt: null,
  },
  revoked: {
    startsAt: '2026-05-20T00:00:00.000Z',
    endsAt: '2026-07-20T00:00:00.000Z',
    revokedAt: '2026-05-25T00:00:00.000Z',
  },
};

export function personaDef(p: Persona): SubjectDef {
  return {
    key: p.key,
    memberType: p.memberType,
    status: p.status,
    home: p.chapter,
    roles: p.roles.map((r) => ({ ...r })),
    specials: p.specials.map((s) => ({
      permission: s.permission,
      scope: s.scope,
      ...(s.chapters ? { chapters: s.chapters } : {}),
      ...SPECIAL_WINDOWS[s.state],
    })),
    linkedTo: p.linkedTo ?? [],
    ats: [CLOCK_ISO],
  };
}

/** Deterministic usernames: first.last in Latin, numeric suffix on collision. */
export function usernames(personas: Persona[]): Map<string, string> {
  const seen = new Set<string>();
  const out = new Map<string, string>();
  for (const p of personas) {
    const base = `${p.names.firstEn}.${p.names.lastEn}`.toLowerCase().replace(/[^a-z.]/g, '');
    let candidate = base;
    for (let n = 1; seen.has(candidate); n += 1) candidate = `${base}${n}`;
    seen.add(candidate);
    out.set(p.key, candidate);
  }
  return out;
}
