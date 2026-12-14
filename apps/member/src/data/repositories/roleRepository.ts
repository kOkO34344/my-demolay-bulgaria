import type {
  ID,
  ImportedPositionSummary,
  MappingPreview,
  PositionMappingInput,
  PositionRoleMapping,
  RoleAssignment,
  RoleAssignmentInput,
  RoleAssignmentView,
  RoleRemovalInput,
  RoleAssignmentQuery,
  RoleDefinition,
  SpecialAssignment,
  SpecialAssignmentInput,
  SpecialAssignmentQuery,
  SpecialAssignmentView,
} from '@/domain';

/** Roles, assignments, special (time-boxed) permissions and position-to-role mappings. */
export interface RoleRepository {
  /** GET /api/v1/roles — role definitions with their permission grants. */
  listRoleDefinitions(): Promise<RoleDefinition[]>;

  /**
   * GET /api/v1/role-assignments?chapter_id=&role=&include_ended= (role.read in scope).
   * Returns views with the member's name and chapter; ended rows (with `includeEnded`) carry who
   * ended them and why. Newest first. The caller's own roles are always visible.
   */
  listAssignments(query?: RoleAssignmentQuery): Promise<RoleAssignmentView[]>;

  /**
   * POST /api/v1/members/{user_id}/roles { role, scope, reason } — adds a manual role (a person
   * holds zero or more). Order as `assign_role`: reason, scope, target visible and active (not a
   * parent), then the escalation checks.
   * @throws ConflictError('admin.errors.roleAlreadyHeld') when an open manual row exists,
   *   ForbiddenError('role_escalation' | 'self_action' | 'permission_denied' | 'invalid_transition').
   */
  assignRole(input: RoleAssignmentInput): Promise<RoleAssignment>;

  /**
   * POST /api/v1/role-assignments/{id}/end — ends the term of one role (history is kept).
   * A role that comes from a position mapping cannot be ended (`invalid_transition`); the last
   * system administrator's role is kept (`ConflictError('dbCore.errors.lastAdmin')`).
   * @throws ForbiddenError('permission_denied' | 'role_escalation' | 'self_action' | 'invalid_transition'),
   *   ConflictError, NotFoundError
   */
  removeRole(input: RoleRemovalInput): Promise<RoleAssignment>;

  /** GET /api/v1/special-assignments?user_id=&include_inactive= */
  listSpecialAssignments(query?: SpecialAssignmentQuery): Promise<SpecialAssignmentView[]>;

  /**
   * POST /api/v1/special-assignments — at most 180 days, only the ten allowlisted permissions.
   * @throws ValidationError (`endsAt` `dbCore.errors.invalidDuration`, `approverId`
   *   `admin.errors.invalidApprover`), ForbiddenError (escalation, self, not allowlisted)
   */
  createSpecialAssignment(input: SpecialAssignmentInput): Promise<SpecialAssignment>;

  /** POST /api/v1/special-assignments/{id}/revoke { reason } */
  revokeSpecialAssignment(id: ID, reason: string): Promise<SpecialAssignment>;

  /** GET /api/v1/position-mappings */
  listMappings(): Promise<PositionRoleMapping[]>;

  /** POST /api/v1/position-mappings (role.mapping.manage) */
  createMapping(input: PositionMappingInput): Promise<PositionRoleMapping>;

  /** PUT /api/v1/position-mappings/{id} */
  updateMapping(id: ID, input: PositionMappingInput): Promise<PositionRoleMapping>;

  /** DELETE /api/v1/position-mappings/{id} */
  deleteMapping(id: ID): Promise<void>;

  /**
   * GET /api/v1/position-mappings/preview?position_code= — evaluates rules without applying them.
   * Counts active registry people in the chapters the caller may read (`role.read`).
   */
  previewMapping(positionCode: string): Promise<MappingPreview>;

  /**
   * GET /api/v1/positions — every position code in the registry (also one with no visible holder),
   * ordered by code, with the holders the caller may see and the mapping that applies.
   */
  listImportedPositions(): Promise<ImportedPositionSummary[]>;

  /**
   * POST /api/v1/position-mappings/reapply { position_code? } (`reapply_position_mappings`).
   * Recomputes the position-derived role of every registry person with a matching member, through
   * the identity-checked path; manual roles are never touched. Each change is audited and the
   * member is notified.
   * @throws ForbiddenError without both `role.mapping.manage` and `integration.manage`,
   *   ValidationError for a malformed position code.
   */
  reapplyMappings(positionCode?: string): Promise<{ changed: number }>;
}
