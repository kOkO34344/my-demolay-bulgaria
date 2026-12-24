import type {
  MemberType,
  AccountStatus,
  AnnouncementStatus,
  AssignmentSource,
  DigestFrequency,
  SpecialAssignmentState,
  AttendanceStatus,
  AudienceScope,
  AudienceVisibility,
  AuditAction,
  EntityType,
  EventCategory,
  EventStatus,
  Locale,
  NotificationCategory,
  ObligatoryDayId,
  ParticipantVisibility,
  Permission,
  ResourceCategory,
  ResourceLanguage,
  Role,
  RsvpStatus,
  ScopeLevel,
  SyncExceptionKind,
  SyncExceptionStatus,
  SyncJobStatus,
  TranslationState,
} from '@/domain';

/**
 * Canonical i18n keys for every domain enum. Use these instead of building key strings by hand:
 *   t(labelKeys.role(role)), t(labelKeys.contentStatus(post.status))
 * The parity test guarantees each key exists in EN and BG.
 */
export const labelKeys = {
  role: (role: Role) => `roles.${role}.name`,
  roleDescription: (role: Role) => `roles.${role}.description`,
  /** "No role" — member-type access only. */
  noRole: 'roleNone',
  memberType: (type: MemberType) => `memberTypes.${type}.name`,
  memberTypeDescription: (type: MemberType) => `memberTypes.${type}.description`,
  scopeLevel: (level: ScopeLevel) => `scopes.${level}.name`,
  scopeLevelDescription: (level: ScopeLevel) => `scopes.${level}.description`,
  permission: (permission: Permission) => `permissions.items.${permission}.label`,
  permissionDescription: (permission: Permission) => `permissions.items.${permission}.description`,
  permissionGroup: (group: string) => `permissions.groups.${group}`,
  contentStatus: (status: AnnouncementStatus) => `contentStatus.${status}`,
  eventStatus: (status: EventStatus) => `eventStatus.${status}`,
  audienceScope: (scope: AudienceScope) => `audience.scope.${scope}`,
  audienceVisibility: (visibility: AudienceVisibility) => `audience.visibility.${visibility}`,
  eventCategory: (category: EventCategory) => `eventCategories.${category}`,
  resourceCategory: (category: ResourceCategory) => `resourceCategories.${category}`,
  resourceLanguage: (language: ResourceLanguage) => `resourceLanguages.${language}`,
  rsvp: (status: RsvpStatus) => `rsvpStatus.${status}`,
  attendance: (status: AttendanceStatus) => `attendanceStatus.${status}`,
  participantVisibility: (v: ParticipantVisibility) => `participantVisibility.${v}`,
  obligatoryDay: (id: ObligatoryDayId) => `obligatoryDayNames.${id}`,
  accountStatus: (status: AccountStatus) => `accountStatus.${status}`,
  notificationCategory: (category: NotificationCategory) => `notificationCategories.${category}`,
  syncStatus: (status: SyncJobStatus) => `syncStatus.${status}`,
  syncExceptionKind: (kind: SyncExceptionKind) => `syncExceptionKind.${kind}`,
  syncExceptionStatus: (status: SyncExceptionStatus) => `syncExceptionStatus.${status}`,
  syncResolutionAction: (
    action:
      | 'map_position'
      | 'merge_records'
      | 'assign_chapter'
      | 'accept_external'
      | 'keep_local'
      | 'manual',
  ) => `syncResolutionAction.${action}`,
  translationState: (state: TranslationState) => `translationState.${state}`,
  entityType: (type: EntityType) => `entityTypes.${type}`,
  auditAction: (action: AuditAction) => `auditActions.${action}`,
  language: (lang: Locale) => `languages.${lang}`,
  languageCode: (lang: Locale) => `languages.code.${lang}`,
  languageEndonym: (lang: Locale) => `languages.endonym.${lang}`,
  digest: (frequency: DigestFrequency) => `digest.${frequency}`,
  specialAssignmentState: (state: SpecialAssignmentState) => `specialAssignmentState.${state}`,
  assignmentSource: (source: AssignmentSource) => `assignmentSource.${source}`,
  theme: (preference: 'light' | 'dark' | 'system') => `theme.${preference}`,
  /** Registry of people (M2d). M2d.2 declares the domain unions that these literals mirror. */
  claimState: (state: 'unclaimed' | 'invited' | 'claimed' | 'minor_waiting' | 'lost') =>
    `claimState.${state}`,
  waveStatus: (status: 'planned' | 'open' | 'closed') => `waveStatus.${status}`,
  parentStatus: (status: 'mason' | 'senior_demolay' | 'both' | 'neither' | 'unknown') =>
    `parentStatus.${status}`,
  minorReviewStatus: (
    status: 'waiting_parent' | 'waiting_consent' | 'ready' | 'approved' | 'rejected',
  ) => `minorReviewStatus.${status}`,
  chapterKind: (kind: 'chapter' | 'at_large' | 'national_staff') => `chapterKind.${kind}`,
  invitationKind: (kind: 'staff' | 'claim' | 'minor_claim') => `invitationKind.${kind}`,
} as const;
