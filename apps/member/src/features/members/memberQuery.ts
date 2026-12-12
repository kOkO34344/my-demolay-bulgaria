import {
  ACCOUNT_STATUSES,
  MEMBER_TYPES,
  ROLES,
  type AccountStatus,
  type MemberListQuery,
  type MemberType,
  type Role,
} from '@/domain';

/** Roster size, passed explicitly by the page (the repository defaults to 25 as well). */
export const MEMBERS_PAGE_SIZE = 25;

/** The roster's URL state: `?q=&status=&role=&memberType=&chapter=&page=&member=<userId>`. */
export interface MemberUrlState {
  q: string;
  status: AccountStatus | 'all';
  role: Role | 'all';
  memberType: MemberType | 'all';
  chapter: string;
  /** 1-based. */
  page: number;
  /** User id of the open drawer, or null. */
  member: string | null;
}

export const DEFAULT_MEMBER_URL_STATE: MemberUrlState = {
  q: '',
  status: 'all',
  role: 'all',
  memberType: 'all',
  chapter: 'all',
  page: 1,
  member: null,
};

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | 'all' {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : 'all';
}

export function parseMemberQuery(params: URLSearchParams): MemberUrlState {
  const page = Number.parseInt(params.get('page') ?? '1', 10);
  const member = params.get('member')?.trim();
  return {
    q: (params.get('q') ?? '').trim(),
    status: oneOf(params.get('status'), ACCOUNT_STATUSES),
    role: oneOf(params.get('role'), ROLES),
    memberType: oneOf(params.get('memberType'), MEMBER_TYPES),
    chapter: params.get('chapter')?.trim() || 'all',
    page: Number.isFinite(page) && page > 1 ? page : 1,
    member: member ? member : null,
  };
}

/** Defaults are left out so that the URL stays short and linkable. */
export function serializeMemberQuery(state: MemberUrlState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.status !== 'all') params.set('status', state.status);
  if (state.role !== 'all') params.set('role', state.role);
  if (state.memberType !== 'all') params.set('memberType', state.memberType);
  if (state.chapter !== 'all') params.set('chapter', state.chapter);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.member) params.set('member', state.member);
  return params;
}

/** The repository query for the current URL state (the drawer's `member` is not a list filter). */
export function toMemberListQuery(state: MemberUrlState): MemberListQuery {
  return {
    page: state.page,
    pageSize: MEMBERS_PAGE_SIZE,
    ...(state.q ? { search: state.q } : {}),
    ...(state.status !== 'all' ? { status: state.status } : {}),
    ...(state.role !== 'all' ? { role: state.role } : {}),
    ...(state.memberType !== 'all' ? { memberType: state.memberType } : {}),
    ...(state.chapter !== 'all' ? { chapterId: state.chapter } : {}),
  };
}

/** Any list filter (search included) is active. */
export function hasActiveMemberFilters(state: MemberUrlState): boolean {
  return (
    !!state.q ||
    state.status !== 'all' ||
    state.role !== 'all' ||
    state.memberType !== 'all' ||
    state.chapter !== 'all'
  );
}
