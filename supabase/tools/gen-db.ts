/**
 * Database generator: turns the TypeScript source of truth into SQL and JSON so the two cannot drift.
 *   npm run db:gen         writes every generated file
 *   npm run db:gen:check   writes nothing, exits 1 if anything would change
 * Emits: supabase/generated/{authz,shapes}.json, the generated authz reference migration (only when
 * the grants hash changed; never edits an applied file), supabase/seeds/20_fixtures_core.sql,
 * supabase/tests/golden/can_cases.json and the pgTAP files 20_can_parity.sql and 25_helper_parity.sql.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { MEMBER_TYPE_GRANTS } from '@/auth/memberTypes';
import {
  buildAuthzReference,
  canonicalAuthzText,
  stableStringify,
  type AuthzReference,
} from '@/auth/authzExport';
import { MEMBER_TYPES } from '@/domain';

import {
  assignCases,
  evaluate,
  helperParitySql,
  paritySubjects,
  parityTestSql,
  scopeContainsCases,
  specialAssignmentCases,
  TARGETS,
} from './gen/corpus';
import { fixturesSql } from './gen/fixtures';
import { CHAPTER_ID, CLOCK_ISO, ROOT, loadPersonas, personaDef, toSubject, uid } from './gen/model';

const CHECK = process.argv.includes('--check');
const files = new Map<string, string>();
const emit = (relative: string, content: string): void => {
  files.set(path.join(ROOT, relative), content);
};

// ---- 1. authz.json and the reference migration -------------------------------------------------------
for (const memberType of MEMBER_TYPES) {
  for (const grant of MEMBER_TYPE_GRANTS[memberType]) {
    if (grant.scope === 'national' || grant.scope === 'system') {
      throw new Error(
        `MEMBER_TYPE_GRANTS ${memberType}/${grant.permission} has scope ${grant.scope}: the SQL base is resolved with the home chapter only. Add a golden case and extend effective_grants_for first.`,
      );
    }
  }
}

const reference = buildAuthzReference();
const sha = createHash('sha256').update(canonicalAuthzText(reference)).digest('hex');
emit('generated/authz.json', stableStringify({ grantsSha256: sha, ...reference }));

const migrationsDir = path.join(ROOT, 'migrations');
const generatedMigrations = readdirSync(migrationsDir)
  .filter((f) => /_authz_reference_.*\.sql$/.test(f))
  .sort();
const newest = generatedMigrations.at(-1);
const newestHash = newest
  ? /-- grants-sha256: ([0-9a-f]{64})/.exec(
      readFileSync(path.join(migrationsDir, newest), 'utf8'),
    )?.[1]
  : undefined;

const sqlList = (values: string[]): string => values.map((v) => `'${v}'`).join(', ');
const sqlArr = (values: string[]): string => `array[${sqlList(values)}]::text[]`;

function referenceMigration(ref: AuthzReference, hash: string, marker: string): string {
  const rows = (items: string[]): string => items.join(',\n');
  const perms = ref.permissions.map(
    (p) => `  ('${p.code}', '${p.grp}', ${sqlArr(p.scopeLevels)}, ${p.plannedPhase ?? 'null'})`,
  );
  const roles = ref.roles.map(
    (r) =>
      `  ('${r.code}', '${r.level}', ${r.rank}, ${sqlArr(r.allowedScopeLevels)}, '${r.defaultScopeLevel}')`,
  );
  const roleGrants = ref.roleGrants.map(
    (g) => `  ('${g.role}', '${g.permission}', '${g.scopeLevel}', ${g.nationalOnly}, ${g.linked})`,
  );
  const typeGrants = ref.memberTypeGrants.map(
    (g) => `  ('${g.memberType}', '${g.permission}', '${g.scopeLevel}', ${g.linked})`,
  );
  const limits = Object.entries(ref.limits).map(([k, v]) => `  ('${k}', ${v})`);
  const counts = {
    permissions: ref.permissions.length,
    roles: ref.roles.length,
    role_grants: ref.roleGrants.length,
    member_type_grants: ref.memberTypeGrants.length,
    special_assignable: ref.specialAssignable.length,
    limits: Object.keys(ref.limits).length,
  };
  return `-- grants-sha256: ${hash}
-- ${marker}
-- Authz reference data, emitted from apps/member/src/auth (permissions, roles, member-type grants,
-- special-assignment allowlist) and apps/member/src/domain/limits.ts. Idempotent: upsert, delete of
-- stale rows, update of app.authz_meta. Never edited once applied; a changed hash writes a new file.

insert into app.permissions (code, grp, scope_levels, planned_phase) values
${rows(perms)}
on conflict (code) do update set grp = excluded.grp, scope_levels = excluded.scope_levels, planned_phase = excluded.planned_phase;

insert into app.roles (code, level, rank, allowed_scope_levels, default_scope_level) values
${rows(roles)}
on conflict (code) do update set level = excluded.level, rank = excluded.rank,
  allowed_scope_levels = excluded.allowed_scope_levels, default_scope_level = excluded.default_scope_level;

delete from app.role_grants g where (g.role, g.permission) not in (select v.role, v.permission from (values
${rows(ref.roleGrants.map((g) => `  ('${g.role}', '${g.permission}')`))}
) as v (role, permission));
insert into app.role_grants (role, permission, scope_level, national_only, linked) values
${rows(roleGrants)}
on conflict (role, permission) do update set scope_level = excluded.scope_level,
  national_only = excluded.national_only, linked = excluded.linked;

delete from app.member_type_grants g where (g.member_type, g.permission) not in (select v.member_type, v.permission from (values
${rows(ref.memberTypeGrants.map((g) => `  ('${g.memberType}', '${g.permission}')`))}
) as v (member_type, permission));
insert into app.member_type_grants (member_type, permission, scope_level, linked) values
${rows(typeGrants)}
on conflict (member_type, permission) do update set scope_level = excluded.scope_level, linked = excluded.linked;

delete from app.special_assignable_permissions where permission not in (${sqlList(ref.specialAssignable)});
insert into app.special_assignable_permissions (permission) values
${rows(ref.specialAssignable.map((p) => `  ('${p}')`))}
on conflict do nothing;

delete from app.roles where code not in (${sqlList(ref.roles.map((r) => r.code))});
delete from app.permissions where code not in (${sqlList(ref.permissions.map((p) => p.code))});

delete from app.limits where key not in (${sqlList(Object.keys(ref.limits))});
insert into app.limits (key, value) values
${rows(limits)}
on conflict (key) do update set value = excluded.value;

insert into app.authz_meta (key, value) values
  ('grants_sha256', '${hash}'),
  ('counts', '${JSON.stringify(counts)}')
on conflict (key) do update set value = excluded.value;
`;
}

const REMOTE_APPLIED = path.join(ROOT, '.remote-applied');
if (newestHash !== sha) {
  let name: string;
  let marker: string;
  if (existsSync(REMOTE_APPLIED)) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    name = `${stamp}_authz_reference_${sha.slice(0, 8)}.sql`;
    marker = 'generated by gen-db';
  } else {
    const band0 = readdirSync(migrationsDir)
      .filter((f) => /^2026010100\d{4}_/.test(f))
      .map((f) => Number(f.slice(10, 14)));
    const seq = Math.max(899, ...band0) + 1;
    name = `20260101${String(seq).padStart(6, '0')}_authz_reference_${sha.slice(0, 8)}.sql`;
    marker = 'generated by gen-db (band 00)';
  }
  emit(`migrations/${name}`, referenceMigration(reference, sha, marker));
}

// ---- 2. fixtures and parity corpus ------------------------------------------------------------------------
emit('seeds/20_fixtures_core.sql', fixturesSql());
emit('tests/database/20_can_parity.sql', parityTestSql());

const parityDefs = paritySubjects();
const { cases, grants } = evaluate(parityDefs, 'parity:');
emit(
  'tests/golden/can_cases.json',
  stableStringify({
    clock: CLOCK_ISO,
    chapters: CHAPTER_ID,
    targets: TARGETS,
    subjects: parityDefs.map((d) => ({ ...d, userId: toSubject(d, 'parity:').userId })),
    cases,
    grants,
    assignRole: assignCases(),
    specialAssignment: specialAssignmentCases(),
    scopeContains: scopeContainsCases(),
  }),
);

// ---- 3. shapes (every contracts/*.ts export named *_FIELDS) and the helper parity test --------------------
const contractModules = import.meta.glob<Record<string, unknown>>('../contracts/*.ts', {
  eager: true,
});
const shapes: Record<string, string[]> = {};
for (const mod of Object.values(contractModules)) {
  for (const [name, value] of Object.entries(mod)) {
    if (name.endsWith('_FIELDS') && Array.isArray(value))
      shapes[name] = [...(value as string[])].sort();
  }
}
emit('generated/shapes.json', stableStringify(shapes));

const arr = (key: string): string =>
  `array[${(shapes[key] ?? []).map((f) => `'${f}'`).join(', ')}]::text[]`;
const asUser = (p: string): string =>
  `select set_config('request.jwt.claim.sub', tests.uid('${p}')::text, true);`;
const shapeChecks: Array<[string, string, string]> = [
  ['PERSON_REF_FIELDS', `internal.person_ref(tests.uid('u-s03'))`, 'person_ref'],
  ['DIRECTORY_ENTRY_FIELDS', `(public.directory('${CHAPTER_ID['ch-1']}') -> 0)`, 'directory entry'],
  ['MEMBER_SUMMARY_FIELDS', `((public.list_members() -> 'items') -> 0)`, 'list_members item'],
  ['PAGED_FIELDS', `public.list_members()`, 'list_members page'],
  ['SUBJECT_FIELDS', `public.my_subject()`, 'my_subject'],
  ['CHAPTER_FIELDS', `(public.chapter_list() -> 0)`, 'chapter_list item'],
  ['CHAPTER_DETAIL_FIELDS', `public.chapter_get('${CHAPTER_ID['ch-1']}')`, 'chapter_get'],
  ['CURRENT_MEMBER_FIELDS', `public.get_me()`, 'get_me'],
  ['MEMBER_DETAIL_FIELDS', `public.get_member(tests.uid('u-s03'))`, 'get_member'],
  ['PRIVATE_FIELDS', `(public.get_me() -> 'private')`, 'private block'],
];
// Reference-data parity: the loaded reference tables equal the committed export (hash, counts, allowlist, limits).
const metaChecks: string[] = [
  `select is((select value from app.authz_meta where key = 'grants_sha256'), '${sha}', 'authz_meta.grants_sha256 equals the committed hash');`,
  `select is((select count(*)::int from app.permissions), ${reference.permissions.length}, 'app.permissions holds ${reference.permissions.length} rows');`,
  `select is((select count(*)::int from app.roles), ${reference.roles.length}, 'app.roles holds ${reference.roles.length} rows');`,
  `select is((select count(*)::int from app.role_grants), ${reference.roleGrants.length}, 'app.role_grants holds ${reference.roleGrants.length} rows');`,
  `select is((select count(*)::int from app.member_type_grants), ${reference.memberTypeGrants.length}, 'app.member_type_grants holds ${reference.memberTypeGrants.length} rows');`,
  `select is((select array_agg(permission order by permission) from app.special_assignable_permissions), ${sqlArr([...reference.specialAssignable].sort())}, 'app.special_assignable_permissions equals SPECIAL_ASSIGNABLE_PERMISSIONS');`,
  `select is((select jsonb_object_agg(key, value) from app.limits), '${JSON.stringify(reference.limits)}'::jsonb, 'app.limits equals DB_LIMITS');`,
];
const shapeSql = [
  '-- Reference data parity (supabase/generated/authz.json).',
  ...metaChecks,
  '-- Shape parity: exact key sets of the foundation RPC outputs (supabase/generated/shapes.json).',
  asUser('u-officer'),
  ...shapeChecks.map(
    ([key, expr, label]) =>
      `select is(tests.keys(${expr}), ${arr(key)}, '${label} keys equal ${key}');`,
  ),
  "select set_config('request.jwt.claim.sub', '', true);",
].join('\n');
emit(
  'tests/database/25_helper_parity.sql',
  helperParitySql({ sql: shapeSql, count: shapeChecks.length + metaChecks.length }),
);

void loadPersonas;
void personaDef;
void uid;

// ---- write or check ------------------------------------------------------------------------------------------
let stale = 0;
for (const [file, content] of files) {
  const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (current === content) continue;
  stale += 1;
  if (CHECK) {
    console.error(`stale: ${path.relative(ROOT, file)}`);
  } else {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
    console.log(`wrote ${path.relative(ROOT, file)}`);
  }
}
if (CHECK && stale > 0) {
  console.error('Generated files are out of date: run `npm run db:gen` and commit the result.');
  process.exit(1);
}
if (stale === 0) console.log('generated files are up to date');
