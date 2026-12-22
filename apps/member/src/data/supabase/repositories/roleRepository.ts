import {
  ImportedPositionSchema,
  MappingPreviewSchema,
  PositionRoleMappingSchema,
  RoleAssignmentSchema,
  SpecialAssignmentSchema,
} from '@db/contracts/admin';
import { z } from 'zod';

import { listRoleDefinitions } from '@/auth/roles';
import { specialAssignmentState } from '@/auth/policy';
import { NotFoundError } from '@/data/errors';
import type { RoleRepository } from '@/data/repositories';
import type {
  ImportedPositionSummary,
  LocalizedText,
  MappingPreview,
  PersonRef,
  PositionRoleMapping,
  RoleAssignment,
  RoleAssignmentView,
  SpecialAssignment,
  SpecialAssignmentView,
} from '@/domain';
import { clock } from '@/lib/clock';

import { isUuid, localized, toIsoDateTime } from '../dto';
import { toSupabaseError } from '../errors';
import { callRpc, type SupabaseDeps } from '../rpc';
import { toRoleAssignment, toSpecialAssignment } from '../session';

const ROLE_COLUMNS =
  'id, user_id, role, scope_level, chapter_ids, member_chapter_id, source, mapping_id, assigned_by, reason, started_at, ended_at, ended_by, ended_reason, created_at';
const SPECIAL_COLUMNS =
  'id, user_id, permission, scope_level, chapter_ids, member_chapter_id, starts_at, ends_at, assigned_by, reason, revoked_at, revoked_by, revoked_reason, created_at';
const MAPPING_COLUMNS =
  'id, position_code, position_title_en, position_title_bg, role, scope_level, priority, active, notes, updated_at, updated_by, created_at';
const MEMBER_COLUMNS = 'user_id, display_name_en, display_name_bg, avatar_path, chapter_id';

/** What a reader sees for a person whose name the database does not show them (decision 31). */
const NEUTRAL_NAME: LocalizedText = localized('Member', 'Член');

const importedListSchema = z.array(ImportedPositionSchema);
const changedSchema = z.strictObject({ changed: z.number().int().min(0) });

/** The same name lookup for every view: one query for all the people of the page. */
async function readNames(
  deps: SupabaseDeps,
  ids: readonly string[],
): Promise<Map<string, PersonRef>> {
  const unique = [...new Set(ids.filter((id) => isUuid(id)))];
  const names = new Map<string, PersonRef>();
  if (unique.length === 0) return names;
  const { data, error } = await deps.client
    .from('members')
    .select(MEMBER_COLUMNS)
    .in('user_id', unique);
  if (error) throw toSupabaseError(error);
  for (const row of data ?? []) {
    names.set(row.user_id, {
      id: row.user_id,
      displayName: localized(row.display_name_en, row.display_name_bg),
      avatarUrl: row.avatar_path,
    });
  }
  return names;
}

const personOf = (names: Map<string, PersonRef>, id: string): PersonRef =>
  names.get(id) ?? { id, displayName: NEUTRAL_NAME, avatarUrl: null };

function toMapping(dto: z.infer<typeof PositionRoleMappingSchema>): PositionRoleMapping {
  return {
    id: dto.id,
    positionCode: dto.positionCode,
    positionTitle: dto.positionTitle,
    role: dto.role as PositionRoleMapping['role'],
    scopeLevel: dto.scopeLevel,
    priority: dto.priority,
    active: dto.active,
    notes: dto.notes,
    updatedAt: dto.updatedAt,
    updatedBy: dto.updatedBy,
  };
}

function toAssignment(dto: z.infer<typeof RoleAssignmentSchema>): RoleAssignment {
  return dto as unknown as RoleAssignment;
}

function toSpecial(dto: z.infer<typeof SpecialAssignmentSchema>): SpecialAssignment {
  return {
    ...dto,
    approverId: dto.approverId ?? '',
    createdBy: dto.createdBy ?? '',
  } as unknown as SpecialAssignment;
}

/**
 * Supabase implementation of `RoleRepository` (M4a.10). Lists read the three views (RLS decides the
 * rows) and join the names of the page's people in one `members` query; writes go through the
 * `public.*` RPCs and carry the request id.
 */
export function createSupabaseRoleRepository(deps: SupabaseDeps): RoleRepository {
  return {
    listRoleDefinitions: () => Promise.resolve(listRoleDefinitions()),

    async listAssignments(query = {}) {
      let request = deps.client.from('role_assignments_v').select(ROLE_COLUMNS);
      if (query.chapterId) request = request.eq('member_chapter_id', query.chapterId);
      if (query.role && query.role !== 'all') request = request.eq('role', query.role);
      if (query.userId) request = request.eq('user_id', query.userId);
      if (!query.includeEnded) request = request.is('ended_at', null);
      const { data, error } = await request
        .order('started_at', { ascending: false })
        .order('id', { ascending: true });
      if (error) throw toSupabaseError(error);
      const rows = data ?? [];
      const names = await readNames(deps, [
        ...rows.map((row) => row.user_id),
        ...rows.flatMap((row) => (row.ended_by ? [row.ended_by] : [])),
      ]);
      const views = rows.map((row): RoleAssignmentView => ({
        ...toRoleAssignment(row),
        member: personOf(names, row.user_id),
        memberChapterId: row.member_chapter_id,
        endedBy: row.ended_at && row.ended_by ? personOf(names, row.ended_by) : null,
        endedReason: row.ended_at ? (row.ended_reason ?? null) : null,
      }));
      return deps.signer.signPersonRefs(views);
    },

    async assignRole(input) {
      if (!isUuid(input.userId)) throw new NotFoundError('member', input.userId);
      const dto = await callRpc(
        deps,
        'assign_role',
        {
          p_user_id: input.userId,
          p_role: input.role,
          p_scope: input.scope,
          p_reason: input.reason,
        },
        {
          audited: true,
          entity: { type: 'member', id: input.userId },
          contract: RoleAssignmentSchema,
        },
      );
      return toAssignment(dto);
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
      return toAssignment(dto);
    },

    async listSpecialAssignments(query = {}) {
      let request = deps.client.from('special_assignments_v').select(SPECIAL_COLUMNS);
      if (query.userId) request = request.eq('user_id', query.userId);
      const { data, error } = await request
        .order('created_at', { ascending: false })
        .order('id', { ascending: true });
      if (error) throw toSupabaseError(error);
      const now = clock.now();
      const rows = (data ?? []).map((row) => {
        const assignment = toSpecialAssignment(row);
        return { row, assignment, state: specialAssignmentState(assignment, now) };
      });
      const wanted = query.includeInactive
        ? rows
        : rows.filter(({ state }) => state === 'active' || state === 'scheduled');
      const names = await readNames(
        deps,
        wanted.map(({ row }) => row.user_id),
      );
      const views = wanted.map(({ row, assignment, state }): SpecialAssignmentView => ({
        ...assignment,
        member: personOf(names, row.user_id),
        memberChapterId: row.member_chapter_id,
        state,
      }));
      return deps.signer.signPersonRefs(views);
    },

    async createSpecialAssignment(input) {
      if (!isUuid(input.userId)) throw new NotFoundError('member', input.userId);
      const dto = await callRpc(
        deps,
        'create_special_assignment',
        {
          p_user_id: input.userId,
          p_permission: input.permission,
          p_scope: input.scope,
          p_starts_at: toIsoDateTime(input.startsAt),
          p_ends_at: toIsoDateTime(input.endsAt),
          p_reason: input.reason,
          p_approver_id: input.approverId,
        },
        {
          audited: true,
          entity: { type: 'member', id: input.userId },
          contract: SpecialAssignmentSchema,
        },
      );
      return toSpecial(dto);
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
      return toSpecial(dto);
    },

    async listMappings() {
      const { data, error } = await deps.client
        .from('position_role_mappings_v')
        .select(MAPPING_COLUMNS)
        .order('priority', { ascending: false })
        .order('position_code', { ascending: true });
      if (error) throw toSupabaseError(error);
      return (data ?? []).map((row): PositionRoleMapping => ({
        id: row.id,
        positionCode: row.position_code,
        positionTitle: localized(row.position_title_en, row.position_title_bg),
        role: row.role as PositionRoleMapping['role'],
        scopeLevel: row.scope_level as PositionRoleMapping['scopeLevel'],
        priority: row.priority,
        active: row.active,
        notes: row.notes ?? '',
        updatedAt: toIsoDateTime(row.updated_at),
        updatedBy: row.updated_by,
      }));
    },

    async createMapping(input) {
      const dto = await callRpc(
        deps,
        'create_position_mapping',
        { p_input: input },
        { audited: true, contract: PositionRoleMappingSchema },
      );
      return toMapping(dto);
    },

    async updateMapping(id, input) {
      if (!isUuid(id)) throw new NotFoundError('position_mapping', id);
      const dto = await callRpc(
        deps,
        'update_position_mapping',
        { p_id: id, p_input: input },
        {
          audited: true,
          entity: { type: 'position_mapping', id },
          contract: PositionRoleMappingSchema,
        },
      );
      return toMapping(dto);
    },

    async deleteMapping(id) {
      if (!isUuid(id)) throw new NotFoundError('position_mapping', id);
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
      return {
        positionCode: dto.positionCode,
        matchedMapping: dto.matchedMapping ? toMapping(dto.matchedMapping) : null,
        role: dto.role as MappingPreview['role'],
        scopeLevel: dto.scopeLevel,
        exampleScope: dto.exampleScope,
        affectedMemberCount: dto.affectedMemberCount,
      };
    },

    async listImportedPositions() {
      const dto = await callRpc(
        deps,
        'list_imported_positions',
        {},
        { contract: importedListSchema },
      );
      return (dto ?? []).map((item): ImportedPositionSummary => ({ ...item }));
    },

    async reapplyMappings(positionCode) {
      const dto = await callRpc(
        deps,
        'reapply_position_mappings',
        { p_position_code: positionCode ?? null },
        { audited: true, contract: changedSchema },
      );
      return { changed: dto.changed };
    },
  };
}
