import { ROLE_DEFINITIONS } from '@/auth/roles';
import type {
  LocalizedText,
  PositionMappingInput,
  PositionRoleMapping,
  Role,
  ScopeLevel,
} from '@/domain';

/** The levels a mapping may use. `self` is never one of them. */
export const MAPPING_SCOPE_LEVELS = ['chapter', 'multi_chapter', 'national', 'system'] as const;

/** Default priority of a new mapping. */
export const DEFAULT_PRIORITY = 100;

/** The select value for "No role" (ritual or ceremonial offices). */
export const NO_ROLE = 'none';

export type RoleChoice = Role | typeof NO_ROLE;

/** Every role can be mapped except the system administrator. */
export function isMappableRole(role: Role): boolean {
  return role !== 'sysadmin';
}

/**
 * The scope levels offered for a role: what the role definition allows, minus `self`. "No role"
 * offers the four non-self levels, because the database wants a valid level for every mapping.
 */
export function scopeLevelsForRole(role: Role | null): ScopeLevel[] {
  if (role === null) return [...MAPPING_SCOPE_LEVELS];
  return ROLE_DEFINITIONS[role].allowedScopeLevels.filter((level) => level !== 'self');
}

/** The level to preselect after the role changes: the current one when it still fits. */
export function scopeLevelAfterRoleChange(role: Role | null, current: ScopeLevel): ScopeLevel {
  const allowed = scopeLevelsForRole(role);
  if (allowed.includes(current)) return current;
  if (role === null) return 'chapter';
  const preferred = ROLE_DEFINITIONS[role].defaultScopeLevel;
  return allowed.includes(preferred) ? preferred : (allowed[0] ?? 'chapter');
}

/** Form values: every field is a string or a boolean so each input stays controlled. */
export interface MappingFormValues {
  positionCode: string;
  positionTitle: LocalizedText;
  role: RoleChoice;
  scopeLevel: ScopeLevel;
  priority: string;
  active: boolean;
  notes: string;
}

export function emptyMappingForm(
  prefill: { code?: string; title?: LocalizedText } = {},
): MappingFormValues {
  return {
    positionCode: (prefill.code ?? '').toUpperCase(),
    positionTitle: { en: prefill.title?.en ?? '', bg: prefill.title?.bg ?? '' },
    role: NO_ROLE,
    scopeLevel: 'chapter',
    priority: String(DEFAULT_PRIORITY),
    active: true,
    notes: '',
  };
}

export function mappingToForm(mapping: PositionRoleMapping): MappingFormValues {
  return {
    positionCode: mapping.positionCode,
    positionTitle: { ...mapping.positionTitle },
    role: mapping.role ?? NO_ROLE,
    scopeLevel: mapping.scopeLevel,
    priority: String(mapping.priority),
    active: mapping.active,
    notes: mapping.notes,
  };
}

/** What the repository validates: trimmed text, the code upper-cased, "none" as a null role. */
export function toMappingInput(values: MappingFormValues): PositionMappingInput {
  const priority = values.priority.trim();
  return {
    positionCode: values.positionCode.trim().toUpperCase(),
    positionTitle: { en: values.positionTitle.en.trim(), bg: values.positionTitle.bg.trim() },
    role: values.role === NO_ROLE ? null : values.role,
    scopeLevel: values.scopeLevel,
    // An empty or non-numeric priority stays NaN so the schema reports it on the field.
    priority: priority === '' ? Number.NaN : Number(priority),
    active: values.active,
    notes: values.notes.trim(),
  };
}

/** The input that makes an existing mapping inactive (used by "Deactivate instead"). */
export function deactivatedInput(mapping: PositionRoleMapping): PositionMappingInput {
  return {
    positionCode: mapping.positionCode,
    positionTitle: { ...mapping.positionTitle },
    role: mapping.role,
    scopeLevel: mapping.scopeLevel,
    priority: mapping.priority,
    active: false,
    notes: mapping.notes,
  };
}

/** The filters in the URL. */
export interface MappingsQuery {
  q: string;
  role: 'all' | typeof NO_ROLE | Role;
  level: 'all' | ScopeLevel;
  activeOnly: boolean;
}

export function parseMappingsQuery(params: URLSearchParams): MappingsQuery {
  const role = params.get('role');
  const level = params.get('level');
  return {
    q: params.get('q') ?? '',
    role:
      role === NO_ROLE || (role && role in ROLE_DEFINITIONS && isMappableRole(role as Role))
        ? (role as MappingsQuery['role'])
        : 'all',
    level: MAPPING_SCOPE_LEVELS.find((l) => l === level) ?? 'all',
    activeOnly: params.get('active') === '1',
  };
}

/** Which mappings the filters keep (the repository already sorts them). */
export function filterMappings(
  mappings: readonly PositionRoleMapping[],
  query: MappingsQuery,
): PositionRoleMapping[] {
  const needle = query.q.trim().toLocaleLowerCase();
  return mappings.filter((m) => {
    if (query.activeOnly && !m.active) return false;
    if (query.level !== 'all' && m.scopeLevel !== query.level) return false;
    if (query.role === NO_ROLE ? m.role !== null : query.role !== 'all' && m.role !== query.role)
      return false;
    if (needle === '') return true;
    return [m.positionCode, m.positionTitle.en, m.positionTitle.bg].some((v) =>
      v.toLocaleLowerCase().includes(needle),
    );
  });
}
