import type {
  AnnouncementFeedQuery,
  AudienceInsightsQuery,
  AuditQuery,
  EntityType,
  EventListQuery,
  ID,
  ManagedAnnouncementQuery,
  MemberListQuery,
  NotificationListQuery,
  PageQuery,
  ResourceListQuery,
  UsageDimension,
  UsageRange,
  RoleAssignmentQuery,
  SpecialAssignmentQuery,
  SyncExceptionQuery,
  TicketListQuery,
  TranslationTaskQuery,
} from '@/domain';
import type {
  DuesMembersQuery,
  DuesOverviewQuery,
  PaymentsJournalQuery,
} from '@/domain/types/dues';
import type { PersonQuery, WaveFilter, WaveNumber } from '@/domain/types/people';

/**
 * Stable, hierarchical query keys. Every key starts with ['mdb', <domain>] so a whole domain can be
 * invalidated with `queryKeys.<domain>.all`. Query objects are part of the key (TanStack hashes them
 * structurally, so `{}` and `{ search: undefined }` differ — pass normalised objects).
 */
const root = ['mdb'] as const;

export const queryKeys = {
  all: root,
  auth: {
    all: [...root, 'auth'] as const,
    session: () => [...root, 'auth', 'session'] as const,
    mfa: () => [...root, 'auth', 'mfa'] as const,
  },
  members: {
    all: [...root, 'members'] as const,
    me: () => [...root, 'members', 'me'] as const,
    list: (query: MemberListQuery) => [...root, 'members', 'list', query] as const,
    detail: (userId: ID) => [...root, 'members', 'detail', userId] as const,
    directory: (chapterId: ID) => [...root, 'members', 'directory', chapterId] as const,
    messages: () => [...root, 'members', 'messages'] as const,
  },
  chapters: {
    all: [...root, 'chapters'] as const,
    list: () => [...root, 'chapters', 'list'] as const,
    detail: (chapterId: ID) => [...root, 'chapters', 'detail', chapterId] as const,
    summaries: () => [...root, 'chapters', 'summaries'] as const,
  },
  posts: {
    all: [...root, 'posts'] as const,
    feed: (query: AnnouncementFeedQuery) => [...root, 'posts', 'feed', query] as const,
    managed: (query: ManagedAnnouncementQuery) => [...root, 'posts', 'managed', query] as const,
    detail: (postId: ID) => [...root, 'posts', 'detail', postId] as const,
    related: (postId: ID) => [...root, 'posts', 'related', postId] as const,
  },
  events: {
    all: [...root, 'events'] as const,
    list: (query: EventListQuery) => [...root, 'events', 'list', query] as const,
    detail: (eventId: ID) => [...root, 'events', 'detail', eventId] as const,
    myRsvp: (eventId: ID) => [...root, 'events', 'myRsvp', eventId] as const,
    participants: (eventId: ID) => [...root, 'events', 'participants', eventId] as const,
    totals: (eventId: ID) => [...root, 'events', 'totals', eventId] as const,
    attendance: (eventId: ID) => [...root, 'events', 'attendance', eventId] as const,
    attendanceGaps: () => [...root, 'events', 'attendanceGaps'] as const,
    prompts: () => [...root, 'events', 'prompts'] as const,
    obligatoryDayEvents: (year: number) =>
      [...root, 'events', 'obligatoryDayEvents', year] as const,
  },
  resources: {
    all: [...root, 'resources'] as const,
    list: (query: ResourceListQuery) => [...root, 'resources', 'list', query] as const,
    detail: (resourceId: ID) => [...root, 'resources', 'detail', resourceId] as const,
  },
  notifications: {
    all: [...root, 'notifications'] as const,
    list: (query: NotificationListQuery) => [...root, 'notifications', 'list', query] as const,
    unreadCount: () => [...root, 'notifications', 'unreadCount'] as const,
    preferences: () => [...root, 'notifications', 'preferences'] as const,
  },
  audit: {
    all: [...root, 'audit'] as const,
    list: (query: AuditQuery) => [...root, 'audit', 'list', query] as const,
    entity: (entityType: EntityType, entityId: ID) =>
      [...root, 'audit', 'entity', entityType, entityId] as const,
    member: (userId: ID) => [...root, 'audit', 'member', userId] as const,
  },
  roles: {
    all: [...root, 'roles'] as const,
    definitions: () => [...root, 'roles', 'definitions'] as const,
    assignments: (query: RoleAssignmentQuery) => [...root, 'roles', 'assignments', query] as const,
    specialAssignments: (query: SpecialAssignmentQuery) =>
      [...root, 'roles', 'special', query] as const,
    mappings: () => [...root, 'roles', 'mappings'] as const,
    mappingPreview: (positionCode: string) =>
      [...root, 'roles', 'mappingPreview', positionCode] as const,
    positions: () => [...root, 'roles', 'positions'] as const,
  },
  sync: {
    all: [...root, 'sync'] as const,
    status: () => [...root, 'sync', 'status'] as const,
    jobs: () => [...root, 'sync', 'jobs'] as const,
    job: (jobId: ID) => [...root, 'sync', 'job', jobId] as const,
    exceptions: (query: SyncExceptionQuery) => [...root, 'sync', 'exceptions', query] as const,
  },
  translations: {
    all: [...root, 'translations'] as const,
    tasks: (query: TranslationTaskQuery) => [...root, 'translations', 'tasks', query] as const,
  },
  signup: {
    all: [...root, 'signup'] as const,
    options: () => [...root, 'signup', 'options'] as const,
  },
  verifications: {
    all: [...root, 'verifications'] as const,
    list: () => [...root, 'verifications', 'list'] as const,
  },
  invitations: {
    all: [...root, 'invitations'] as const,
    list: () => [...root, 'invitations', 'list'] as const,
    preview: (token: string) => [...root, 'invitations', 'preview', token] as const,
  },
  onboarding: {
    all: [...root, 'onboarding'] as const,
    mine: () => [...root, 'onboarding', 'mine'] as const,
    insights: (query: AudienceInsightsQuery) => [...root, 'onboarding', 'insights', query] as const,
  },
  chapterQuestionnaire: {
    all: [...root, 'chapterQuestionnaire'] as const,
    mine: () => [...root, 'chapterQuestionnaire', 'mine'] as const,
    overview: () => [...root, 'chapterQuestionnaire', 'overview'] as const,
    review: (chapterId: ID) => [...root, 'chapterQuestionnaire', 'review', chapterId] as const,
  },
  helpdesk: {
    all: [...root, 'helpdesk'] as const,
    lists: () => [...root, 'helpdesk', 'list'] as const,
    list: (query: TicketListQuery) => [...root, 'helpdesk', 'list', query] as const,
    detail: (ticketId: ID) => [...root, 'helpdesk', 'detail', ticketId] as const,
    queueCounts: () => [...root, 'helpdesk', 'queueCounts'] as const,
    europeCoordinator: () => [...root, 'helpdesk', 'europeCoordinator'] as const,
  },
  people: {
    all: [...root, 'people'] as const,
    lists: () => [...root, 'people', 'list'] as const,
    list: (query: PersonQuery) => [...root, 'people', 'list', query] as const,
    detail: (id: ID) => [...root, 'people', 'detail', id] as const,
    restricted: (id: ID) => [...root, 'people', 'restricted', id] as const,
    enrichment: (query: PageQuery) => [...root, 'people', 'enrichment', query] as const,
    chapter: (chapterId: ID, query: PageQuery) =>
      [...root, 'people', 'chapter', chapterId, query] as const,
  },
  dues: {
    all: [...root, 'dues'] as const,
    my: (person?: ID) => [...root, 'dues', 'my', person ?? 'self'] as const,
    overview: (query?: DuesOverviewQuery) => [...root, 'dues', 'overview', query ?? {}] as const,
    members: (query?: DuesMembersQuery) => [...root, 'dues', 'members', query ?? {}] as const,
    payments: (query?: PaymentsJournalQuery) => [...root, 'dues', 'payments', query ?? {}] as const,
    ledger: (person: ID) => [...root, 'dues', 'ledger', person] as const,
    receipt: (paymentId: ID) => [...root, 'dues', 'receipt', paymentId] as const,
  },
  waves: {
    all: [...root, 'waves'] as const,
    list: () => [...root, 'waves', 'list'] as const,
    preview: (wave: WaveNumber, filter?: WaveFilter) =>
      [...root, 'waves', 'preview', wave, filter ?? {}] as const,
  },
  claims: {
    all: [...root, 'claims'] as const,
    mine: () => [...root, 'claims', 'mine'] as const,
    enrichment: () => [...root, 'claims', 'enrichment'] as const,
    chapterOptions: () => [...root, 'claims', 'chapterOptions'] as const,
  },
  minors: {
    all: [...root, 'minors'] as const,
    list: () => [...root, 'minors', 'list'] as const,
  },
  legal: {
    all: [...root, 'legal'] as const,
    status: () => [...root, 'legal', 'status'] as const,
  },
  tours: {
    all: [...root, 'tours'] as const,
    seen: () => [...root, 'tours', 'seen'] as const,
  },
  usage: {
    all: [...root, 'usage'] as const,
    overview: (range: UsageRange) => [...root, 'usage', 'overview', range] as const,
    breakdown: (dimension: UsageDimension, range: UsageRange, feature: string | null) =>
      [...root, 'usage', 'breakdown', dimension, range, feature] as const,
    user: (userId: ID, from: string, to: string) =>
      [...root, 'usage', 'user', userId, from, to] as const,
    recent: (limit: number) => [...root, 'usage', 'recent', limit] as const,
  },
} as const;

export type QueryDomain = Exclude<keyof typeof queryKeys, 'all'>;
