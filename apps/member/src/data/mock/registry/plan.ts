import { db, type RegistryImportRowRecord, type RegistryPersonRecord } from '@/data/store';
import type {
  ID,
  PositionRoleMapping,
  RegistryPlanAction,
  SyncCounts,
  SyncExceptionKind,
} from '@/domain';
import { hashText } from '@/domain/rules/registry';

/**
 * Turns the staged rows into a plan (what `registry_import_validate` computes). Rules in order,
 * per row: a repeated DeM ID is skipped (`duplicate_member`), an unknown chapter code is skipped
 * (`unknown_chapter`), a member under 18 without parental consent is skipped (`missing_consent`),
 * a `left` row has the action `left` (`left_registry`), otherwise the row is an import, an update
 * or unchanged. Rows that are not skipped also raise `unmapped_position` (a code with no mapping
 * at all) and `conflict` (a member who belongs to another chapter). Skipped rows are not counted.
 */

export interface PlannedException {
  kind: SyncExceptionKind;
  externalRef: string;
  code: string | null;
}

export interface PlannedRow {
  rowNo: number;
  action: RegistryPlanAction;
  matchedUserId: ID | null;
}

export interface Plan {
  rows: PlannedRow[];
  counts: SyncCounts;
  exceptions: PlannedException[];
  hash: string;
}

const norm = (value: string | null | undefined): string => value ?? '';

function samePerson(row: RegistryImportRowRecord, person: RegistryPersonRecord): boolean {
  return (
    row.chapterCode === person.chapterCode &&
    norm(row.positionCode) === norm(person.positionCode) &&
    norm(row.positionTitleEn) === norm(person.positionTitleEn) &&
    norm(row.positionTitleBg) === norm(person.positionTitleBg) &&
    row.memberType === person.memberType &&
    person.registryStatus === 'active' &&
    row.identityKey === person.identityKey
  );
}

/** Chapter code of a portal chapter (through the configured registry chapter codes). */
function chapterCodeOf(chapterId: ID): string | null {
  return db.find('registryChapterCodes', (c) => c.chapterId === chapterId)[0]?.code ?? null;
}

export function importRows(importId: ID): RegistryImportRowRecord[] {
  return db
    .find('registryImportRows', (r) => r.importId === importId)
    .sort((a, b) => a.rowNo - b.rowNo);
}

/** Hash of the plan and of everything it depends on, so that a later change is noticed. */
export function planHash(planned: PlannedRow[], rows: RegistryImportRowRecord[]): string {
  const byNo = new Map(rows.map((r) => [r.rowNo, r]));
  const rowPart = planned.map((p) => {
    const r = byNo.get(p.rowNo);
    return [
      p.rowNo,
      p.action,
      r?.demId,
      r?.chapterCode,
      r?.positionCode,
      r?.positionTitleEn,
      r?.positionTitleBg,
      r?.memberType,
      r?.registryStatus,
      r?.identityKey,
    ].join('~');
  });
  const mappingPart = db
    .find('positionMappings', (m) => m.active)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((m: PositionRoleMapping) =>
      [m.id, m.positionCode, m.role, m.scopeLevel, m.priority, m.updatedAt].join('~'),
    );
  const codePart = db
    .list('registryChapterCodes')
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((c) => `${c.code}~${c.chapterId}`);
  return hashText([...rowPart, '|', ...mappingPart, '|', ...codePart].join('\n'));
}

export function buildPlan(importId: ID): Plan {
  const rows = importRows(importId);
  const codes = new Set(db.list('registryChapterCodes').map((c) => c.code));
  const mappingCodes = new Set(db.list('positionMappings').map((m) => m.positionCode));
  const membersByDemId = new Map(
    db.find('members', (m) => m.demId !== null).map((m) => [m.demId as string, m] as const),
  );
  const seen = new Set<string>();
  const planned: PlannedRow[] = [];
  const exceptions: PlannedException[] = [];
  const counts: SyncCounts = { imported: 0, updated: 0, unchanged: 0, deactivated: 0 };

  for (const row of rows) {
    const member = membersByDemId.get(row.demId) ?? null;
    const base = { rowNo: row.rowNo, matchedUserId: member?.userId ?? null };
    const raise = (kind: SyncExceptionKind, code: string | null = null) =>
      exceptions.push({ kind, externalRef: row.externalRef, code });

    if (seen.has(row.demId)) {
      planned.push({ ...base, action: 'skip' });
      raise('duplicate_member');
      continue;
    }
    seen.add(row.demId);
    if (!codes.has(row.chapterCode)) {
      planned.push({ ...base, action: 'skip' });
      raise('unknown_chapter', row.chapterCode);
      continue;
    }
    if (!row.isAdult && !row.parentalConsentDate) {
      planned.push({ ...base, action: 'skip' });
      raise('missing_consent');
      continue;
    }
    if (row.registryStatus === 'left') {
      planned.push({ ...base, action: 'left' });
      counts.deactivated += 1;
      raise('left_registry');
      continue;
    }
    const person = db.get('registryPeople', row.demId);
    let action: RegistryPlanAction = 'import';
    if (person) action = samePerson(row, person) ? 'unchanged' : 'update';
    planned.push({ ...base, action });
    if (action === 'import') counts.imported += 1;
    else if (action === 'update') counts.updated += 1;
    else counts.unchanged += 1;

    if (row.positionCode && !mappingCodes.has(row.positionCode)) {
      raise('unmapped_position', row.positionCode);
    }
    if (member && chapterCodeOf(member.chapterId) !== row.chapterCode) {
      raise('conflict', row.chapterCode);
    }
  }
  return { rows: planned, counts, exceptions, hash: planHash(planned, rows) };
}
