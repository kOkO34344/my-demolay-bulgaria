import {
  can,
  canCreateSpecialAssignment,
  checkAssignRole,
  effectivePermissions,
  grantCovers,
  isLeadershipFor,
  scopeContains,
} from '@/auth/policy';
import { ROLE_DEFINITIONS } from '@/auth/roles';
import {
  PERMISSIONS,
  ROLES,
  type PolicyTarget,
  type Role,
  type Scope,
  type Subject,
} from '@/domain';

import {
  CHAPTER_ID,
  CHAPTER_KEYS,
  CLOCK,
  CLOCK_ISO,
  loadPersonas,
  md5,
  personaDef,
  q,
  qa,
  qb,
  scopeOf,
  toSubject,
  uid,
  type SubjectDef,
} from './model';

const A = CHAPTER_ID['ch-1'];
const B = CHAPTER_ID['ch-2'];
const C = CHAPTER_ID['ch-3'];

/** Equivalence classes of targets. 'SELF', 'LINKED' and 'OTHER' are replaced per subject. */
export const TARGETS: Array<{ label: string; target: Record<string, unknown> }> = [
  { label: 'absent', target: {} },
  { label: 'own chapter', target: { chapterId: A } },
  { label: 'other chapter', target: { chapterId: B } },
  { label: 'third chapter', target: { chapterId: C } },
  { label: 'national object', target: { chapterId: null, level: 'national' } },
  { label: 'chapterId null', target: { chapterId: null } },
  { label: 'null with chapterIds partial', target: { chapterId: null, chapterIds: [A, B] } },
  { label: 'null with chapterIds one', target: { chapterId: null, chapterIds: [A] } },
  { label: 'chapterIds only', target: { chapterIds: [A, B] } },
  { label: 'chapterIds empty', target: { chapterIds: [] } },
  { label: 'level chapter', target: { level: 'chapter' } },
  { label: 'level national only', target: { level: 'national' } },
  { label: 'chapter with level national', target: { chapterId: A, level: 'national' } },
  { label: 'chapter and chapterIds', target: { chapterId: A, chapterIds: [A] } },
  { label: 'owner self', target: { ownerId: 'SELF' } },
  { label: 'owner linked child', target: { ownerId: 'LINKED' } },
  { label: 'owner other', target: { ownerId: 'OTHER' } },
  { label: 'own chapter, owner self', target: { chapterId: A, ownerId: 'SELF' } },
  { label: 'other chapter, owner self', target: { chapterId: B, ownerId: 'SELF' } },
  { label: 'own chapter, owner other', target: { chapterId: A, ownerId: 'OTHER' } },
  { label: 'own chapter, owner linked', target: { chapterId: A, ownerId: 'LINKED' } },
  {
    label: 'national, owner self',
    target: { chapterId: null, level: 'national', ownerId: 'SELF' },
  },
];

export const OTHER_KEY = 'parity-other';

function realize(target: Record<string, unknown>, selfId: string, linkedId: string): PolicyTarget {
  const text = JSON.stringify(target)
    .replace('"SELF"', JSON.stringify(selfId))
    .replace('"LINKED"', JSON.stringify(linkedId))
    .replace('"OTHER"', JSON.stringify(uid(OTHER_KEY)));
  return JSON.parse(text) as PolicyTarget;
}

// ---- synthetic subjects ------------------------------------------------------------------------
const YOUTH: Role[] = ['ch_mc', 'ch_sc', 'ch_jc', 'ch_sec'];
const base = (key: string, over: Partial<SubjectDef> = {}): SubjectDef => ({
  key,
  memberType: 'advisor',
  status: 'active',
  home: 'ch-1',
  roles: [],
  specials: [],
  linkedTo: [],
  ats: [CLOCK_ISO],
  ...over,
});

export function paritySubjects(): SubjectDef[] {
  const subjects: SubjectDef[] = [];
  for (const role of ROLES) {
    const level = ROLE_DEFINITIONS[role].level;
    const scope = role === 'sysadmin' ? 'system' : level === 'national' ? 'national' : 'chapter';
    subjects.push(
      base(`role:${role}`, {
        memberType: YOUTH.includes(role) ? 'active' : 'advisor',
        roles: [
          {
            role,
            scope,
            ...(scope === 'chapter' ? { chapters: ['ch-1'] } : {}),
            source: 'manual',
          },
        ],
      }),
    );
  }
  subjects.push(
    base('child', { memberType: 'active' }),
    base('type:active', { memberType: 'active' }),
    base('type:senior', { memberType: 'senior' }),
    base('type:advisor', { memberType: 'advisor' }),
    base('type:parent', { memberType: 'parent' }),
    base('parent:linked', { memberType: 'parent', linkedTo: ['child'] }),
    base('active:home3', { memberType: 'active', home: 'ch-3' }),
    // a chapter role whose chapter is not the home chapter
    base('role:ch_sec@ch-3', {
      memberType: 'active',
      roles: [{ role: 'ch_sec', scope: 'chapter', chapters: ['ch-3'], source: 'manual' }],
    }),
    base('role:nat_coord@home3', {
      home: 'ch-3',
      roles: [{ role: 'nat_coord', scope: 'national', source: 'mapping' }],
    }),
    base('multi:sec1-treas2', {
      memberType: 'active',
      roles: [
        { role: 'ch_sec', scope: 'chapter', chapters: ['ch-1'], source: 'manual' },
        { role: 'ch_treas', scope: 'chapter', chapters: ['ch-2'], source: 'manual' },
      ],
    }),
    base('multi:chairman-ch1-ch2', {
      roles: [
        {
          role: 'ch_chairman',
          scope: 'multi_chapter',
          chapters: ['ch-1', 'ch-2'],
          source: 'manual',
        },
      ],
    }),
    base('multi:sec-one-of-multi', {
      memberType: 'active',
      roles: [{ role: 'ch_sec', scope: 'multi_chapter', chapters: ['ch-2'], source: 'manual' }],
    }),
    // grants capped or widened by the assignment scope
    base('odd:ch_sec-national', {
      memberType: 'active',
      roles: [{ role: 'ch_sec', scope: 'national', source: 'manual' }],
    }),
    base('odd:nat_sec-chapter', {
      roles: [{ role: 'nat_sec', scope: 'chapter', chapters: ['ch-1'], source: 'manual' }],
    }),
    base('odd:nat_rep-multi', {
      roles: [
        { role: 'nat_rep', scope: 'multi_chapter', chapters: ['ch-1', 'ch-2'], source: 'manual' },
      ],
    }),
    base('odd:sysadmin-national', {
      roles: [{ role: 'sysadmin', scope: 'national', source: 'manual' }],
    }),
    base('odd:nat_mc-chapter', {
      roles: [{ role: 'nat_mc', scope: 'chapter', chapters: ['ch-2'], source: 'manual' }],
    }),
    base('odd:advisor+ch_sec', {
      roles: [
        { role: 'advisor', scope: 'national', source: 'mapping' },
        { role: 'ch_sec', scope: 'chapter', chapters: ['ch-1'], source: 'manual' },
      ],
    }),
    // special assignments, evaluated at the window boundaries
    base('special:chapter', {
      memberType: 'active',
      specials: [
        {
          permission: 'event.create',
          scope: 'chapter',
          chapters: ['ch-1'],
          startsAt: '2026-05-20T00:00:00.000Z',
          endsAt: '2026-06-30T00:00:00.000Z',
        },
      ],
      ats: [
        '2026-05-19T23:59:59.999Z',
        '2026-05-20T00:00:00.000Z',
        CLOCK_ISO,
        '2026-06-29T23:59:59.999Z',
        '2026-06-30T00:00:00.000Z',
        '2026-07-15T00:00:00.000Z',
      ],
    }),
    base('special:national-revoked', {
      memberType: 'active',
      specials: [
        {
          permission: 'resource.upload',
          scope: 'national',
          startsAt: '2026-05-01T00:00:00.000Z',
          endsAt: '2026-07-01T00:00:00.000Z',
          revokedAt: '2026-05-25T12:00:00.000Z',
        },
      ],
      ats: [
        '2026-05-25T11:59:59.999Z',
        '2026-05-25T12:00:00.000Z',
        '2026-05-26T00:00:00.000Z',
        '2026-05-10T00:00:00.000Z',
      ],
    }),
    base('special:multi', {
      memberType: 'active',
      specials: [
        {
          permission: 'post.create',
          scope: 'multi_chapter',
          chapters: ['ch-1', 'ch-2'],
          startsAt: '2026-05-01T00:00:00.000Z',
          endsAt: '2026-07-01T00:00:00.000Z',
        },
        {
          permission: 'attendance.manage',
          scope: 'chapter',
          chapters: ['ch-3'],
          startsAt: '2026-05-01T00:00:00.000Z',
          endsAt: '2026-07-01T00:00:00.000Z',
        },
      ],
    }),
    base('special:with-role', {
      memberType: 'active',
      roles: [{ role: 'ch_sec', scope: 'chapter', chapters: ['ch-1'], source: 'manual' }],
      specials: [
        {
          permission: 'event.update',
          scope: 'chapter',
          chapters: ['ch-2'],
          startsAt: '2026-05-01T00:00:00.000Z',
          endsAt: '2026-07-01T00:00:00.000Z',
        },
      ],
    }),
  );
  for (const status of ['pending', 'suspended', 'expelled'] as const) {
    subjects.push(
      base(`locked:${status}:sysadmin`, {
        status,
        roles: [{ role: 'sysadmin', scope: 'system', source: 'manual' }],
      }),
      base(`locked:${status}:sec`, {
        status,
        memberType: 'active',
        roles: [{ role: 'ch_sec', scope: 'chapter', chapters: ['ch-1'], source: 'manual' }],
        specials: [
          {
            permission: 'event.create',
            scope: 'chapter',
            chapters: ['ch-1'],
            startsAt: '2026-05-20T00:00:00.000Z',
            endsAt: '2026-06-30T00:00:00.000Z',
          },
        ],
      }),
    );
  }
  // the linked parent is itself a locked-parent case too
  subjects.push(
    base('locked:suspended:parent', {
      status: 'suspended',
      memberType: 'parent',
      linkedTo: ['child'],
    }),
  );
  return subjects;
}

// ---- evaluation --------------------------------------------------------------------------------
export interface CaseRow {
  subject: string;
  at: string;
  permission: string;
  bits: string;
}
export interface GrantRow {
  subject: string;
  at: string;
  md5: string;
  count: number;
}

export function grantLine(g: {
  permission: string;
  scope: Scope;
  nationalOnly?: boolean | undefined;
  linked?: boolean | undefined;
  source: string;
}): string {
  const ids = [...(g.scope.chapterIds ?? [])].sort().join(',');
  return [
    g.permission,
    g.scope.level,
    ids,
    g.nationalOnly ? 't' : 'f',
    g.linked ? 't' : 'f',
    g.source,
  ].join('|');
}

export function evaluate(
  defs: SubjectDef[],
  prefix: string,
): { cases: CaseRow[]; grants: GrantRow[] } {
  const cases: CaseRow[] = [];
  const grants: GrantRow[] = [];
  for (const def of defs) {
    const subject = toSubject(def, prefix);
    const linked = uid(`${prefix}child`);
    const realized = TARGETS.map(({ target }) => realize(target, subject.userId, linked));
    for (const at of def.ats) {
      const when = new Date(at);
      const effective = effectivePermissions(subject, when);
      for (const permission of PERMISSIONS) {
        const own = effective.filter((g) => g.permission === permission);
        // identical to policy.can(): some grant of the permission covers the target
        const bits = realized
          .map((t) => (own.some((g) => grantCovers(g, t, subject)) ? '1' : '0'))
          .join('');
        cases.push({ subject: def.key, at, permission, bits });
      }
      const lines = effective.map(grantLine).sort();
      grants.push({ subject: def.key, at, md5: md5(lines.join('\n')), count: lines.length });
    }
  }
  return { cases, grants };
}

// ---- helper expectations (persona subjects) -------------------------------------------------------
export interface HelperRow {
  subject: string;
  permission: string;
  chaptersFor: string[];
  holdsAll: boolean;
  holdsNational: boolean;
  anywhere: boolean;
}

export function helperRows(subject: Subject, key: string): HelperRow[] {
  return PERMISSIONS.map((permission) => {
    const own = effectivePermissions(subject, CLOCK).filter((g) => g.permission === permission);
    const chapters = CHAPTER_KEYS.map((k) => CHAPTER_ID[k]).filter((id) =>
      own.some((g) => grantCovers(g, { chapterId: id }, subject)),
    );
    return {
      subject: key,
      permission,
      chaptersFor: chapters.sort(),
      holdsAll: own.some(
        (g) => (g.scope.level === 'national' || g.scope.level === 'system') && !g.nationalOnly,
      ),
      holdsNational: own.some((g) => g.scope.level === 'national' || g.scope.level === 'system'),
      anywhere: can(subject, permission, undefined, CLOCK),
    };
  });
}

export interface AddressedRow {
  subject: string;
  permission: string;
  scope: string;
  ids: string[];
  readAddressed: boolean;
  leadership: boolean;
}

export function addressedRows(subject: Subject, key: string): AddressedRow[] {
  const rows: AddressedRow[] = [];
  const shapes: Array<[string, string[]]> = [
    ['national', []],
    ['europe', []],
    ['chapter', [A]],
    ['chapter', [B]],
    ['multi_chapter', [A, B]],
    ['multi_chapter', []],
  ];
  for (const permission of ['feed.read', 'resource.read'] as const) {
    for (const [scope, ids] of shapes) {
      const org = scope === 'national' || scope === 'europe';
      const readAddressed = org
        ? can(subject, permission, undefined, CLOCK)
        : ids.some((chapterId) => can(subject, permission, { chapterId }, CLOCK));
      rows.push({
        subject: key,
        permission,
        scope,
        ids,
        readAddressed,
        leadership: isLeadershipFor(subject, scope as 'national', ids, CLOCK),
      });
    }
  }
  return rows;
}

// ---- TS-only golden sections (assign role, special assignment, scope containment) ---------------
export function assignCases(): unknown[] {
  const holders: SubjectDef[] = [
    base('assign:sysadmin', { roles: [{ role: 'sysadmin', scope: 'system', source: 'manual' }] }),
    base('assign:sysadmin-national', {
      roles: [{ role: 'sysadmin', scope: 'national', source: 'manual' }],
    }),
    base('assign:exec_director', {
      roles: [{ role: 'exec_director', scope: 'national', source: 'manual' }],
    }),
    base('assign:ch_chairman', {
      roles: [{ role: 'ch_chairman', scope: 'chapter', chapters: ['ch-1'], source: 'manual' }],
    }),
  ];
  const scopes: Scope[] = [
    { level: 'chapter', chapterIds: [A] },
    { level: 'chapter', chapterIds: [A, B] },
    { level: 'multi_chapter', chapterIds: [A, B] },
    { level: 'national' },
    { level: 'system' },
  ];
  const current: Array<Role[] | undefined> = [
    undefined,
    ['ch_chairman'],
    ['sysadmin'],
    ['nat_sec'],
  ];
  const out: unknown[] = [];
  for (const holder of holders) {
    const subject = toSubject(holder, 'parity:');
    for (const role of ROLES) {
      for (const scope of scopes) {
        for (const currentRoles of current) {
          const target = { userId: uid(OTHER_KEY), ...(currentRoles ? { currentRoles } : {}) };
          out.push({
            subject: holder.key,
            role,
            scope,
            currentRoles: currentRoles ?? null,
            result: checkAssignRole(subject, role, scope, target, CLOCK),
          });
        }
      }
    }
  }
  return out;
}

export function specialAssignmentCases(): unknown[] {
  const holders = paritySubjects().filter((d) =>
    [
      'role:sysadmin',
      'role:exec_director',
      'role:ch_chairman',
      'role:ch_sec',
      'type:active',
    ].includes(d.key),
  );
  const scopes: Scope[] = [
    { level: 'chapter', chapterIds: [A] },
    { level: 'chapter', chapterIds: [B] },
    { level: 'national' },
    { level: 'self' },
  ];
  const out: unknown[] = [];
  for (const holder of holders) {
    const subject = toSubject(holder, 'parity:');
    for (const permission of PERMISSIONS) {
      for (const scope of scopes) {
        out.push({
          subject: holder.key,
          permission,
          scope,
          allowed: canCreateSpecialAssignment(subject, permission, scope, uid(OTHER_KEY), CLOCK),
        });
      }
    }
  }
  return out;
}

export function scopeContainsCases(): unknown[] {
  const scopes: Scope[] = [
    { level: 'self' },
    { level: 'chapter', chapterIds: [A] },
    { level: 'chapter', chapterIds: [B] },
    { level: 'multi_chapter', chapterIds: [A, B] },
    { level: 'multi_chapter', chapterIds: [A] },
    { level: 'national' },
    { level: 'system' },
  ];
  const out: unknown[] = [];
  for (const outer of scopes)
    for (const inner of scopes) out.push({ outer, inner, contains: scopeContains(outer, inner) });
  return out;
}

// ---- SQL emitters --------------------------------------------------------------------------------
const TARGET_SQL = (alias: string, uidExpr: string): string =>
  `replace(replace(replace(${alias}::text, '"SELF"', to_jsonb(${uidExpr})::text), '"LINKED"', to_jsonb(tests.uid('parity:child'))::text), '"OTHER"', to_jsonb(tests.uid('${OTHER_KEY}'))::text)::jsonb`;

function chaptersSql(): string {
  const rows = CHAPTER_KEYS.map((k, i) => {
    return `  (${q(CHAPTER_ID[k])}, ${q(`parity-ch-${i + 1}`)}, ${q(`Parity chapter ${i + 1}`)}, ${q(`Парити обител ${i + 1}`)}, 'Sofia', 'София')`;
  });
  return `insert into public.chapters (id, slug, name_en, name_bg, city_en, city_bg) values\n${rows.join(',\n')}\non conflict do nothing;`;
}

export function parityTestSql(): string {
  const defs = paritySubjects();
  const { cases, grants } = evaluate(defs, 'parity:');
  const lines: string[] = [];
  lines.push('-- GENERATED by supabase/tools/gen-db.ts (npm run db:gen). Do not edit.');
  lines.push(
    '-- Decision parity: SQL internal.can_for() equals TS policy.can() for every (subject x permission x target x instant).',
  );
  lines.push(
    '-- Subjects are synthetic rows inside this rolled-back transaction (independent of seeds).',
  );
  lines.push('begin;');
  lines.push('select plan(3);');
  lines.push(chaptersSql());
  defs.forEach((def, i) => {
    const id = `tests.uid('parity:${def.key}')`;
    lines.push(
      `insert into auth.users (id, email) values (${id}, ${q(`parity-${i}@example.org`)});`,
    );
    lines.push(
      `insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg, member_type, status, chapter_id, is_fictional) values (${id}, ${q(`parity.subject${i}`)}, 'P', 'П', ${q(`S${i}`)}, ${q(`С${i}`)}, ${q(`P S${i}`)}, ${q(`П С${i}`)}, ${q(def.memberType)}, 'active', ${q(CHAPTER_ID[def.home])}, true);`,
    );
  });
  defs.forEach((def) => {
    const id = `tests.uid('parity:${def.key}')`;
    for (const r of def.roles) {
      const sc = scopeOf(r);
      lines.push(
        `insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source) values (${id}, ${q(r.role)}, ${q(sc.level)}, ${sc.chapterIds ? qa(sc.chapterIds) : 'null'}, ${q(r.source)});`,
      );
    }
    for (const s of def.specials) {
      const sc = scopeOf(s);
      lines.push(
        `insert into public.special_assignments (user_id, permission, scope_level, chapter_ids, starts_at, ends_at, revoked_at) values (${id}, ${q(s.permission)}, ${q(sc.level)}, ${sc.chapterIds ? qa(sc.chapterIds) : 'null'}, ${q(s.startsAt)}, ${q(s.endsAt)}, ${s.revokedAt ? q(s.revokedAt) : 'null'});`,
      );
    }
  });
  defs.forEach((def) => {
    for (const child of def.linkedTo) {
      lines.push(
        `insert into public.parent_child_links (parent_id, child_id, source) values (tests.uid('parity:${def.key}'), tests.uid('parity:${child}'), 'manual');`,
      );
    }
  });
  defs.forEach((def) => {
    if (def.status !== 'active') {
      lines.push(
        `update public.members set status = ${q(def.status)} where user_id = tests.uid('parity:${def.key}');`,
      );
    }
  });
  lines.push(
    'create temp table parity_targets (idx int primary key, t jsonb not null) on commit drop;',
  );
  lines.push(
    `insert into parity_targets values\n${TARGETS.map((t, i) => `  (${i + 1}, ${q(JSON.stringify(t.target))}::jsonb)`).join(',\n')};`,
  );
  lines.push(
    'create temp table parity_expect (subject text not null, at timestamptz not null, permission text not null, bits text not null) on commit drop;',
  );
  for (let i = 0; i < cases.length; i += 500) {
    const chunk = cases.slice(i, i + 500);
    lines.push(
      `insert into parity_expect values\n${chunk.map((c) => `  (${q(c.subject)}, ${q(c.at)}, ${q(c.permission)}, ${q(c.bits)})`).join(',\n')};`,
    );
  }
  lines.push(
    'create temp table parity_grants (subject text not null, at timestamptz not null, md5 text not null, n int not null) on commit drop;',
  );
  lines.push(
    `insert into parity_grants values\n${grants.map((g) => `  (${q(g.subject)}, ${q(g.at)}, ${q(g.md5)}, ${g.count})`).join(',\n')};`,
  );
  lines.push(`select is_empty($$
  select c.subject, c.at, c.permission, t.idx
    from parity_expect c
    cross join parity_targets t
   where internal.can_for(tests.uid('parity:' || c.subject), c.permission, ${TARGET_SQL('t.t', "tests.uid('parity:' || c.subject)")}, c.at)
         is distinct from (substr(c.bits, t.idx, 1) = '1')
$$, 'SQL can() equals TS can() for every subject, permission, target and instant');`);
  lines.push(`select is_empty($$
  select g.subject, g.at
    from parity_grants g
   where g.n <> (select count(*) from internal.effective_grants_for(tests.uid('parity:' || g.subject), g.at))
      or g.md5 <> md5(coalesce((select string_agg(l, E'\\n' order by l collate "C") from (
           select e.permission || '|' || e.scope_level || '|' || coalesce((select string_agg(c::text, ',' order by c::text collate "C") from unnest(e.chapter_ids) c), '')
                  || '|' || case when e.national_only then 't' else 'f' end || '|' || case when e.linked then 't' else 'f' end || '|' || e.source as l
             from internal.effective_grants_for(tests.uid('parity:' || g.subject), g.at) e) x), ''))
$$, 'SQL effective_grants_for() equals TS effectivePermissions() row for row');`);
  lines.push(`select is(
  (select count(*)::int from parity_expect), ${cases.length}, 'the corpus holds ${cases.length} (subject, instant, permission) rows');`);
  lines.push('select * from finish();');
  lines.push('rollback;');
  return `${lines.join('\n')}\n`;
}

export function helperParityHeader(): string {
  const personas = loadPersonas();
  const lines: string[] = [];
  lines.push('-- GENERATED by supabase/tools/gen-db.ts (npm run db:gen). Do not edit.');
  lines.push(
    '-- Helper parity: chapters_for, holds_all_chapters, holds_national, can_anywhere, can_read_addressed,',
  );
  lines.push(
    '-- is_leadership_for for every persona and permission, derived from the TS policy at the fixed clock.',
  );
  lines.push(
    '-- Claims are set with set_config only (no role switch); fixtures come from seeds/20_fixtures_core.sql.',
  );
  void personas;
  return lines.join('\n');
}

export function helperParitySql(shapes: { sql: string; count: number }): string {
  const personas = loadPersonas();
  const defs = personas.map(personaDef);
  const idsByKey = new Map(personas.map((p) => [p.key, uid(p.key)]));
  void idsByKey;
  const rows: HelperRow[] = [];
  const addressed: AddressedRow[] = [];
  for (const def of defs) {
    const subject = toSubject(def, '');
    rows.push(...helperRows(subject, def.key));
    addressed.push(...addressedRows(subject, def.key));
  }
  const lines: string[] = [helperParityHeader(), 'begin;', `select plan(${6 + shapes.count});`];
  lines.push(`select tests.set_now('${CLOCK_ISO}');`);
  lines.push(
    'create temp table helper_expect (subject text, permission text, chapters uuid[], holds_all boolean, holds_national boolean, anywhere boolean) on commit drop;',
  );
  for (let i = 0; i < rows.length; i += 400) {
    lines.push(
      `insert into helper_expect values\n${rows
        .slice(i, i + 400)
        .map(
          (r) =>
            `  (${q(r.subject)}, ${q(r.permission)}, ${qa(r.chaptersFor)}, ${qb(r.holdsAll)}, ${qb(r.holdsNational)}, ${qb(r.anywhere)})`,
        )
        .join(',\n')};`,
    );
  }
  lines.push(
    'create temp table addressed_expect (subject text, permission text, scope text, ids uuid[], read_addressed boolean, leadership boolean) on commit drop;',
  );
  for (let i = 0; i < addressed.length; i += 400) {
    lines.push(
      `insert into addressed_expect values\n${addressed
        .slice(i, i + 400)
        .map(
          (r) =>
            `  (${q(r.subject)}, ${q(r.permission)}, ${q(r.scope)}, ${qa(r.ids)}, ${qb(r.readAddressed)}, ${qb(r.leadership)})`,
        )
        .join(',\n')};`,
    );
  }
  // Evaluate each helper as the persona by setting claims inside a SECURITY DEFINER-free loop (as owner).
  lines.push(`create temp table helper_actual (subject text, permission text, chapters uuid[], holds_all boolean, holds_national boolean, anywhere boolean) on commit drop;
do $$
declare
  r record;
begin
  for r in select distinct subject from helper_expect order by subject loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', tests.uid(r.subject), 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', tests.uid(r.subject)::text, true);
    insert into helper_actual
    select r.subject, p.code, app.chapters_for(p.code), app.holds_all_chapters(p.code), app.holds_national(p.code), app.can_anywhere(p.code)
      from app.permissions p;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;`);
  lines.push(`create temp table addressed_actual (subject text, permission text, scope text, ids uuid[], read_addressed boolean, leadership boolean) on commit drop;
do $$
declare
  r record;
begin
  for r in select distinct subject from addressed_expect order by subject loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', tests.uid(r.subject), 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', tests.uid(r.subject)::text, true);
    insert into addressed_actual
    select e.subject, e.permission, e.scope, e.ids, app.can_read_addressed(e.permission, e.scope, e.ids), app.is_leadership_for(e.scope, e.ids)
      from addressed_expect e where e.subject = r.subject;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;`);
  lines.push(`select is_empty($$ select a.subject, a.permission from helper_expect e join helper_actual a using (subject, permission)
  where e.chapters is distinct from a.chapters $$, 'chapters_for() equals TS for every persona and permission');`);
  lines.push(`select is_empty($$ select a.subject, a.permission from helper_expect e join helper_actual a using (subject, permission)
  where e.holds_all is distinct from a.holds_all or e.holds_national is distinct from a.holds_national $$, 'holds_all_chapters() and holds_national() equal TS');`);
  lines.push(`select is_empty($$ select a.subject, a.permission from helper_expect e join helper_actual a using (subject, permission)
  where e.anywhere is distinct from a.anywhere $$, 'can_anywhere() equals TS');`);
  lines.push(
    `select is((select count(*)::int from helper_actual), ${rows.length}, 'every persona and permission was compared');`,
  );
  lines.push(`select is_empty($$ select e.subject, e.permission, e.scope from addressed_expect e join addressed_actual a using (subject, permission, scope, ids)
  where e.read_addressed is distinct from a.read_addressed $$, 'can_read_addressed() equals TS');`);
  lines.push(`select is_empty($$ select e.subject, e.scope from addressed_expect e join addressed_actual a using (subject, permission, scope, ids)
  where e.leadership is distinct from a.leadership $$, 'is_leadership_for() equals TS');`);
  lines.push(shapes.sql);
  lines.push('select * from finish();');
  lines.push('rollback;');
  return `${lines.join('\n')}\n`;
}
