import {
  ImportedPositionSchema,
  MappingPreviewSchema,
  PositionRoleMappingSchema,
  RoleAssignmentSchema,
  SpecialAssignmentSchema,
} from '@db/contracts/admin';
import { z } from 'zod';

import { listRoleDefinitions } from '@/auth/roles';
import { NotFoundError } from '@/data/errors';
import type { RoleRepository } from '@/data/repositories';
import type {
  MappingPreview,
  PersonRef,
  PositionRoleMapping,
  RoleAssignment,
  RoleAssignmentView,
  Scope,
  SpecialAssignment,
  SpecialAssignmentState,
  SpecialAssignmentView,
} from '@/domain';
import { clock } from '@/lib/clock';

import { isUuid, toIsoDateTime } from '../dto';
import { toSupabaseError } from '../errors';
import { callRpc, type SupabaseDeps } from '../rpc';

/** The neutral label of a person the caller may not read (decision 31). */
const UNKNOWN_MEMBER = { en: 'Member', bg: 'Член' } as const;

interface MemberNameRow {
  user_id: string;
  display_name_en: string;
  display_name_bg: string;
  avatar_path: string | null;
  chapter_id: string | null;
}

interface RoleRow {
  id: string;
  user_id: string;
  role: string;
  scope_level: string;
  chapter_ids: string[] | null;
  source: string;
  mapping_id: string | null;
  assigned_by: string | null;
  started_at: string;
  reason: string | null;
  ended_at: string | null;
  ended_by: string | null;
  ended_reason: string | null;
  member_chapter_id: string | null;
}

interface SpecialRow {
  id: string;
  user_id: string;
  permission: string;
  scope_level: string;
  chapter_ids: string[] | null;
  starts_at: string;
  ends_at: string;
  reason: string | null;
  assigned_by: string | null;
  created_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  revoked_reason: string | null;
  member_chapter_id: string | null;
}

interface MappingRow {
  id: string;
  position_code: string;
  position_title_en: string;
  position_title_bg: string;
  role: string | null;
  scope_level: string;
  priority: number;
  active: boolean;
  notes: string | null;
  updated_at: string;
  updated_by: string | null;
}

const ROLE_COLUMNS =
  'id, user_id, role, scope_level, chapter_ids, source, mapping_id, assigned_by, started_at, reason, ended_at, ended_by, ended_reason, member_chapter_id';
const SPECIAL_COLUMNS =
  'id, user_id, permission, scope_level, chapter_ids, starts_at, ends_at, reason, assigned_by, created_at, revoked_at, revoked_by, revoked_reason, member_chapter_id';
const MAPPING_COLUMNS =
  'id, position_code, position_title_en, position_title_bg, role, scope_level, priority, active, notes, updated_at, updated_by';

function toScope(level: string, chapterIds: string[] | null): Scope {
  const scope = { level } as Scope;
  if (chapterIds && chapterIds.length > 0) scope.chapterIds = chapterIds;
  return scope;
}

/** A scope as the RPCs take it: `{ level, chapterIds? }`, nothing else. */
function scopeArg(scope: Scope): Record<string, unknown> {
  return scope.chapterIds && scope.chapterIds.length > 0
    ? { level: scope.level, chapterIds: scope.chapterIds }
    : { level: scope.level };
}

function mappingFromRow(row: MappingRow): PositionRoleMapping {
  return {
    id: row.id,
    positionCode: row.position_code,
    positionTitle: { en: row.position_title_en, bg: row.position_title_bg },
    role: row.role as PositionRoleMapping['role'],
    scopeLevel: row.scope_level as PositionRoleMapping['scopeLevel'],
    priority: row.priority,
    active: row.active,
    notes: row.notes ?? '',
    updatedAt: toIsoDateTime(row.updated_at),
    updatedBy: row.updated_by,
  };
}

function stateOf(
  row: Pick<SpecialRow, 'starts_at' | 'ends_at' | 'revoked_at'>,
  now: number,
): SpecialAssignmentState {
  if (row.revoked_at) return 'revoked';
  if (new Date(row.ends_at).getTime() <= now) return 'expired';
  if (new Date(row.starts_at).getTime() > now) return 'scheduled';
  return 'active';
}

function mappingInput(input: {
  positionCode: string;
  positionTitle: { en: string; bg: string };
  role: string | null;
  scopeLevel: string;
  priority: number;
  active: boolean;
  notes: string;
}): Record<string, unknown> {
  return {
    positionCode: input.positionCode,
    positionTitle: { en: input.positionTitle.en, bg: input.positionTitle.bg },
    role: input.role,
    scopeLevel: input.scopeLevel,
    priority: input.priority,
    active: input.active,
    notes: input.notes,
  };
}

/** The part of a PostgREST filter builder the adapter uses (the fake client has the same). */
interface Query extends PromiseLike<{ data: unknown; error: unknown }> {
  eq(column: string, value: unknown): Query;
  is(column: string, value: null): Query;
  in(column: string, values: string[]): Query;
  order(column: string, options: { ascending: boolean }): Query;
}

const importedPositionListSchema = z.array(ImportedPositionSchema);
const reapplySchema = z.strictObject({ changed: z.number().int().min(0) });

/**
 * Supabase implementation of `RoleRepository` (M4a.10). Role and special assignments come from
 * the views `role_assignments_v` and `special_assignments_v`; the member names the views do not
 * carry are read in ONE query from `members` (policy `members_select_staff`), with signed avatars
 * and a neutral label for a person the caller cannot read. Every write is audited and carries the
 * request id. `listRoleDefinitions` has no SQL source (M2c decision 19).
 */
export function createSupabaseRoleRepository(deps: SupabaseDeps): RoleRepository {
  async function rows<T>(
    table: string,
    columns: string,
    build: (query: Query) => Query = (query) => query,
  ): Promise<T[]> {
    const from = deps.client as unknown as { from(name: string): { select(c: string): Query } };
    const { data, error } = await build(from.from(table).select(columns));
    if (error) throw toSupabaseError(error);
    return (data ?? []) as T[];
  }

  /** `id` to `PersonRef` (and chapter) for every id of a page, in one query. */
  async function names(ids: Array<string | null | undefined>): Promise<{
    person: (id: string | null | undefined) => PersonRef;
    chapter: (id: string | null | undefined) => string | null;
  }> {
    const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string'))];
    const byId = new Map<string, MemberNameRow>();
    if (unique.length > 0) {
      const found = await rows<MemberNameRow>(
        'members',
        'user_id, display_name_en, display_name_bg, avatar_path, chapter_id',
        (query) => query.in('user_id', unique),
      );
      for (const row of found) byId.set(row.user_id, row);
    }
    const paths = [...byId.values()].flatMap((row) => (row.avatar_path ? [row.avatar_path] : []));
    const urls = await deps.signer.signMany('avatars', paths);
    return {
      person: (id) => {
        const row = id ? byId.get(id) : undefined;
        return {
          id: id ?? '',
          displayName: row
            ? { en: row.display_name_en, bg: row.display_name_bg }
            : { ...UNKNOWN_MEMBER },
          avatarUrl: (row?.avatar_path && urls.get(row.avatar_path)) || null,
        };
      },
      chapter: (id) => (id ? (byId.get(id)?.chapter_id ?? null) : null),
    };
  }

  const assignmentOf = (row: RoleRow): RoleAssignment => ({
    id: row.id,
    userId: row.user_id,
    role: row.role as RoleAssignment['role'],
    scope: toScope(row.scope_level, row.chapter_ids),
    source: row.source as RoleAssignment['source'],
    mappingId: row.mapping_id,
    assignedBy: row.assigned_by,
    assignedAt: toIsoDateTime(row.started_at),
    reason: row.reason,
    endedAt: row.ended_at ? toIsoDateTime(row.ended_at) : null,
  });

  const specialOf = (row: SpecialRow): SpecialAssignment => ({
    id: row.id,
    userId: row.user_id,
    permission: row.permission as SpecialAssignment['permission'],
    scope: toScope(row.scope_level, row.chapter_ids),
    startsAt: toIsoDateTime(row.starts_at),
    endsAt: toIsoDateTime(row.ends_at),
    reason: row.reason ?? '',
    // SQL keeps only the creator (decision 31): the approver is not known after a reload.
    approverId: row.assigned_by ?? '',
    createdBy: row.assigned_by ?? '',
    createdAt: toIsoDateTime(row.created_at),
    revokedAt: row.revoked_at ? toIsoDateTime(row.revoked_at) : null,
    revokedBy: row.revoked_by,
    revokeReason: row.revoked_reason,
  });

  return {
    listRoleDefinitions: () => Promise.resolve(listRoleDefinitions()),

    async listAssignments(query = {}) {
      const data = await rows<RoleRow>('role_assignments_v', ROLE_COLUMNS, (select) => {
        let q = select;
        if (query.chapterId) q = q.eq('member_chapter_id', query.chapterId);
        if (query.role && query.role !== 'all') q = q.eq('role', query.role);
        if (query.userId) q = q.eq('user_id', query.userId);
        if (!query.includeEnded) q = q.is('ended_at', null);
        return q.order('started_at', { ascending: false }).order('id', { ascending: false });
      });
      const lookup = await names(
        data.flatMap((row) => [row.user_id, row.assigned_by, row.ended_by]),
      );
      return data.map((row): RoleAssignmentView => ({
        ...assignmentOf(row),
        member: lookup.person(row.user_id),
        memberChapterId: row.member_chapter_id ?? lookup.chapter(row.user_id),
        endedBy: row.ended_by ? lookup.person(row.ended_by) : null,
        endedReason: row.ended_reason,
      }));
    },

    async assignRole(input) {
      const dto = await callRpc(
        deps,
        'assign_role',
        {
          p_user_id: input.userId,
          p_role: input.role,
          p_scope: scopeArg(input.scope),
          p_reason: input.reason,
        },
        { audited: true, contract: RoleAssignmentSchema },
      );
      return dto as RoleAssignment;
    },

    async removeRole(input) {
      if (!isUuid(input.assignmentId))
        throw new NotFoundError('role_assignment', input.assignmentId);
      const dto = await callRpc(
        deps,
        'end_role',
        { p_assignment_id: input.assignmentId, p_reason: input.reason },
        {
          audited: true,
          entity: { type: 'role_assignment', id: input.assignmentId },
          contract: RoleAssignmentSchema,
        },
      );
      return dto as RoleAssignment;
    },

    async listSpecialAssignments(query = {}) {
      const now = clock.now().getTime();
      const data = await rows<SpecialRow>('special_assignments_v', SPECIAL_COLUMNS, (select) => {
        let q = select;
        if (query.userId) q = q.eq('user_id', query.userId);
        return q.order('created_at', { ascending: false }).order('id', { ascending: false });
      });
      const lookup = await names(
        data.flatMap((row) => [row.user_id, row.assigned_by, row.revoked_by]),
      );
      return data
        .map((row): SpecialAssignmentView => ({
          ...specialOf(row),
          member: lookup.person(row.user_id),
          memberChapterId: row.member_chapter_id ?? lookup.chapter(row.user_id),
          state: stateOf(row, now),
        }))
        .filter(
          (view) => query.includeInactive || view.state === 'active' || view.state === 'scheduled',
        );
    },

    async createSpecialAssignment(input) {
      const dto = await callRpc(
        deps,
        'create_special_assignment',
        {
          p_user_id: input.userId,
          p_permission: input.permission,
          p_scope: scopeArg(input.scope),
          p_starts_at: input.startsAt,
          p_ends_at: input.endsAt,
          p_reason: input.reason,
          p_approver_id: input.approverId,
        },
        { audited: true, contract: SpecialAssignmentSchema },
      );
      return {
        ...dto,
        approverId: dto.approverId ?? '',
        createdBy: dto.createdBy ?? '',
      } as SpecialAssignment;
    },

    async revokeSpecialAssignment(id, reason) {
      if (!isUuid(id)) throw new NotFoundError('special_assignment', id);
      const dto = await callRpc(
        deps,
        'revoke_special_assignment',
        { p_id: id, p_reason: reason },
        {
          audited: true,
          entity: { type: 'special_assignment', id },
          contract: SpecialAssignmentSchema,
        },
      );
      return {
        ...dto,
        approverId: dto.approverId ?? '',
        createdBy: dto.createdBy ?? '',
      } as SpecialAssignment;
    },

    async listMappings() {
      const data = await rows<MappingRow>('position_role_mappings_v', MAPPING_COLUMNS, (select) => {
        return select
          .order('priority', { ascending: false })
          .order('position_code', { ascending: true });
      });
      return data.map(mappingFromRow);
    },

    async createMapping(input) {
      const dto = await callRpc(
        deps,
        'create_position_mapping',
        { p_input: mappingInput(input) },
        { audited: true, contract: PositionRoleMappingSchema },
      );
      return dto as PositionRoleMapping;
    },

    async updateMapping(id, input) {
      if (!isUuid(id)) throw new NotFoundError('position_mapping', id);
      const dto = await callRpc(
        deps,
        'update_position_mapping',
        { p_id: id, p_input: mappingInput(input) },
        {
          audited: true,
          entity: { type: 'position_mapping', id },
          contract: PositionRoleMappingSchema,
        },
      );
      return dto as PositionRoleMapping;
    },

    async deleteMapping(id) {
      if (!isUuid(id)) throw new NotFoundError('position_mapping', id);
      // The RPC answers `{ id }`; the screens want nothing back.
      await callRpc(
        deps,
        'delete_position_mapping',
        { p_id: id },
        { audited: true, entity: { type: 'position_mapping', id } },
      );
    },

    async previewMapping(positionCode) {
      const dto = await callRpc(
        deps,
        'preview_position_mapping',
        { p_position_code: positionCode },
        { contract: MappingPreviewSchema },
      );
      return dto as MappingPreview;
    },

    async listImportedPositions() {
      const dto = await callRpc(
        deps,
        'list_imported_positions',
        {},
        { contract: importedPositionListSchema },
      );
      return dto ?? [];
    },

    async reapplyMappings(positionCode) {
      const args: Record<string, unknown> = {};
      if (positionCode) args.p_position_code = positionCode;
      const dto = await callRpc(deps, 'reapply_position_mappings', args, {
        audited: true,
        contract: reapplySchema,
      });
      return { changed: dto.changed };
    },
  };
}
