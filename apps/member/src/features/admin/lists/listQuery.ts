import {
  ACCOUNT_STATUSES,
  ANNOUNCEMENT_STATUSES,
  AUDIENCE_SCOPES,
  EVENT_STATUSES,
  EVENT_WHEN,
  MEMBER_TYPES,
  type AccountStatus,
  type AnnouncementStatus,
  type AudienceScope,
  type EventListQuery,
  type EventStatus,
  type EventWhen,
  type ManagedAnnouncementQuery,
  type MemberListQuery,
  type MemberType,
} from '@/domain';

/** Page size of the cross-chapter members list. */
export const ADMIN_MEMBERS_PAGE_SIZE = 25;

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | 'all' {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : 'all';
}

function chapterOf(params: URLSearchParams): string {
  return params.get('chapter')?.trim() || 'all';
}

function searchOf(params: URLSearchParams): string {
  return (params.get('q') ?? '').trim();
}

/** The members list's URL state: `?q=&status=&memberType=&chapter=&page=`. */
export interface AdminMembersState {
  q: string;
  status: AccountStatus | 'all';
  memberType: MemberType | 'all';
  chapter: string;
  /** 1-based. */
  page: number;
}

export const DEFAULT_ADMIN_MEMBERS_STATE: AdminMembersState = {
  q: '',
  status: 'all',
  memberType: 'all',
  chapter: 'all',
  page: 1,
};

export function parseAdminMembers(params: URLSearchParams): AdminMembersState {
  const page = Number.parseInt(params.get('page') ?? '1', 10);
  return {
    q: searchOf(params),
    status: oneOf(params.get('status'), ACCOUNT_STATUSES),
    memberType: oneOf(params.get('memberType'), MEMBER_TYPES),
    chapter: chapterOf(params),
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

/** Defaults are left out so that the URL stays short and linkable. */
export function serializeAdminMembers(state: AdminMembersState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.status !== 'all') params.set('status', state.status);
  if (state.memberType !== 'all') params.set('memberType', state.memberType);
  if (state.chapter !== 'all') params.set('chapter', state.chapter);
  if (state.page > 1) params.set('page', String(state.page));
  return params;
}

export function toAdminMembersQuery(state: AdminMembersState): MemberListQuery {
  return {
    page: state.page,
    pageSize: ADMIN_MEMBERS_PAGE_SIZE,
    ...(state.q ? { search: state.q } : {}),
    ...(state.status !== 'all' ? { status: state.status } : {}),
    ...(state.memberType !== 'all' ? { memberType: state.memberType } : {}),
    ...(state.chapter !== 'all' ? { chapterId: state.chapter } : {}),
  };
}

export function hasAdminMembersFilters(state: AdminMembersState): boolean {
  return (
    !!state.q || state.status !== 'all' || state.memberType !== 'all' || state.chapter !== 'all'
  );
}

/** The content list's URL state: `?q=&status=&scope=&chapter=`. */
export interface AdminContentState {
  q: string;
  status: AnnouncementStatus | 'all';
  scope: AudienceScope | 'all';
  chapter: string;
}

export const DEFAULT_ADMIN_CONTENT_STATE: AdminContentState = {
  q: '',
  status: 'all',
  scope: 'all',
  chapter: 'all',
};

export function parseAdminContent(params: URLSearchParams): AdminContentState {
  return {
    q: searchOf(params),
    status: oneOf(params.get('status'), ANNOUNCEMENT_STATUSES),
    scope: oneOf(params.get('scope'), AUDIENCE_SCOPES),
    chapter: chapterOf(params),
  };
}

export function serializeAdminContent(state: AdminContentState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.status !== 'all') params.set('status', state.status);
  if (state.scope !== 'all') params.set('scope', state.scope);
  if (state.chapter !== 'all') params.set('chapter', state.chapter);
  return params;
}

export function toAdminContentQuery(state: AdminContentState): ManagedAnnouncementQuery {
  return {
    status: state.status,
    scope: state.scope,
    ...(state.q ? { search: state.q } : {}),
    ...(state.chapter !== 'all' ? { chapterId: state.chapter } : {}),
  };
}

export function hasAdminContentFilters(state: AdminContentState): boolean {
  return !!state.q || state.status !== 'all' || state.scope !== 'all' || state.chapter !== 'all';
}

/** The events list's URL state: `?q=&when=&status=&chapter=` (`when` defaults to all). */
export interface AdminEventsState {
  q: string;
  when: EventWhen;
  status: EventStatus | 'all';
  chapter: string;
}

export const DEFAULT_ADMIN_EVENTS_STATE: AdminEventsState = {
  q: '',
  when: 'all',
  status: 'all',
  chapter: 'all',
};

export function parseAdminEvents(params: URLSearchParams): AdminEventsState {
  const when = params.get('when');
  return {
    q: searchOf(params),
    when: (EVENT_WHEN as readonly string[]).includes(when ?? '') ? (when as EventWhen) : 'all',
    status: oneOf(params.get('status'), EVENT_STATUSES),
    chapter: chapterOf(params),
  };
}

export function serializeAdminEvents(state: AdminEventsState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.when !== 'all') params.set('when', state.when);
  if (state.status !== 'all') params.set('status', state.status);
  if (state.chapter !== 'all') params.set('chapter', state.chapter);
  return params;
}

export function toAdminEventsQuery(state: AdminEventsState): EventListQuery {
  return {
    when: state.when,
    includeUnpublished: true,
    status: state.status,
    ...(state.q ? { search: state.q } : {}),
    ...(state.chapter !== 'all' ? { chapterId: state.chapter } : {}),
  };
}

export function hasAdminEventsFilters(state: AdminEventsState): boolean {
  return !!state.q || state.when !== 'all' || state.status !== 'all' || state.chapter !== 'all';
}
