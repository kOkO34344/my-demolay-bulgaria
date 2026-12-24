import { z } from 'zod';

/**
 * Foundation contracts: exact key sets (exported as `*_FIELDS`, collected into
 * supabase/generated/shapes.json by the generator and asserted in pgTAP) and the zod schemas the
 * shape check (supabase/tools/shape-check.ts) parses RPC output with. The TS domain types are not
 * edited in M3; every difference from them is documented here as an override (M4 prerequisites):
 *  - Chapter.meeting is nullable (callers without chapter.read get null);
 *  - CurrentMember.private.email is nullable until the first confirmed e-mail is synced;
 *  - importedPosition is always null until the registry import (admin item) fills it;
 *  - DirectoryEntry.position is always null in M3.
 */

export const PERSON_REF_FIELDS = ['id', 'displayName', 'avatarUrl'] as const;
export const DIRECTORY_ENTRY_FIELDS = [
  'id',
  'displayName',
  'avatarUrl',
  'chapterId',
  'position',
  'positionIsDemoData',
  'isLeader',
  'canContact',
] as const;
export const MEMBER_SUMMARY_FIELDS = [
  'userId',
  'username',
  'displayName',
  'avatarUrl',
  'chapterId',
  'status',
  'memberType',
  'roles',
  'importedPosition',
  'joinedAt',
  'lastLoginAt',
] as const;
export const PAGED_FIELDS = ['items', 'total', 'page', 'pageSize'] as const;
export const SUBJECT_FIELDS = [
  'userId',
  'memberType',
  'accountStatus',
  'homeChapterId',
  'linkedMemberIds',
  'roles',
  'specialAssignments',
] as const;
export const CHAPTER_FIELDS = [
  'id',
  'slug',
  'name',
  'city',
  'description',
  'foundedAt',
  'meeting',
  'status',
  'isFictional',
  'imageUrl',
  'createdAt',
  'updatedAt',
] as const;
export const CHAPTER_DETAIL_FIELDS = [...CHAPTER_FIELDS, 'leaders', 'memberCount'] as const;
const PROFILE_FIELDS = [
  'userId',
  'firstName',
  'lastName',
  'displayName',
  'avatarUrl',
  'memberType',
  'demId',
  'linkedMemberIds',
  'chapterId',
  'importedPosition',
  'joinedAt',
  'bio',
  'notificationPreferences',
  'privacy',
  'account',
  'private',
] as const;
// get_me alone returns the message language (M4a.2); get_member and the other readers do not.
export const CURRENT_MEMBER_FIELDS = [...PROFILE_FIELDS, 'language'] as const;
export const MEMBER_DETAIL_FIELDS = [
  ...PROFILE_FIELDS,
  'roleAssignments',
  'specialAssignments',
] as const;
export const PRIVATE_FIELDS = ['email', 'phone', 'birthDate', 'address', 'consents'] as const;

// ---- zod schemas (strict: a missing, extra or mistyped key fails) ---------------------------------
const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const memberType = z.enum(['active', 'senior', 'advisor', 'parent']);
const accountStatus = z.enum(['pending', 'active', 'suspended', 'expelled']);
const scopeLevel = z.enum(['self', 'chapter', 'multi_chapter', 'national', 'system']);
const scope = z.strictObject({ level: scopeLevel, chapterIds: z.array(id).optional() });

export const personRefSchema = z.strictObject({
  id,
  displayName: localized,
  avatarUrl: z.string().nullable(),
});

export const directoryEntrySchema = z.strictObject({
  id,
  displayName: localized,
  avatarUrl: z.string().nullable(),
  chapterId: id,
  position: localized.nullable(),
  positionIsDemoData: z.boolean(),
  isLeader: z.boolean(),
  canContact: z.boolean(),
});
export const directorySchema = z.array(directoryEntrySchema);

export const roleAssignmentSchema = z.strictObject({
  id,
  userId: id,
  role: z.string(),
  scope,
  source: z.enum(['mapping', 'manual']),
  mappingId: id.nullable(),
  assignedBy: id.nullable(),
  assignedAt: isoDateTime,
  reason: z.string().nullable(),
  endedAt: isoDateTime.nullable(),
});

export const specialAssignmentSchema = z.strictObject({
  id,
  userId: id,
  permission: z.string(),
  scope,
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  reason: z.string(),
  approverId: id.nullable(),
  createdBy: id.nullable(),
  createdAt: isoDateTime,
  revokedAt: isoDateTime.nullable(),
  revokedBy: id.nullable(),
  revokeReason: z.string().nullable(),
});

export const subjectSchema = z.strictObject({
  userId: id,
  memberType,
  accountStatus,
  homeChapterId: id,
  linkedMemberIds: z.array(id),
  roles: z.array(z.strictObject({ role: z.string(), scope })),
  specialAssignments: z.array(specialAssignmentSchema),
});

const channel = z.strictObject({ inApp: z.boolean(), email: z.boolean() });
const preferences = z.strictObject({
  categories: z.strictObject({
    announcements: channel,
    events: channel,
    resources: channel,
    chapter: channel,
    approvals: channel,
    account: channel,
    system: channel,
    chat: channel,
  }),
  digest: z.enum(['off', 'daily', 'weekly']),
});

const account = z.strictObject({
  id,
  username: z.string(),
  status: accountStatus,
  lastLoginAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  mfaEnabled: z.boolean(),
});

const privateBlock = z.strictObject({
  email: z.string().nullable(),
  phone: z.string().nullable(),
  birthDate: isoDate.nullable(),
  address: z.string().nullable(),
  consents: z.array(
    z.strictObject({
      kind: z.enum(['privacy', 'terms', 'photo']),
      version: z.string(),
      acceptedAt: isoDateTime,
    }),
  ),
});

const profile = {
  userId: id,
  firstName: localized,
  lastName: localized,
  displayName: localized,
  avatarUrl: z.string().nullable(),
  memberType,
  demId: z.string().nullable(),
  linkedMemberIds: z.array(id),
  chapterId: id,
  importedPosition: z.null(),
  joinedAt: isoDate.nullable(),
  bio: z.string().nullable(),
  notificationPreferences: preferences,
  privacy: z.strictObject({ showInDirectory: z.boolean(), allowMessages: z.boolean() }),
  account,
};

export const currentMemberSchema = z.strictObject({
  ...profile,
  private: privateBlock,
  language: z.enum(['bg', 'en']),
});
export const memberDetailSchema = z.strictObject({
  ...profile,
  private: privateBlock.nullable(),
  roleAssignments: z.array(roleAssignmentSchema),
  specialAssignments: z.array(specialAssignmentSchema),
});

export const memberSummarySchema = z.strictObject({
  userId: id,
  username: z.string(),
  displayName: localized,
  avatarUrl: z.string().nullable(),
  chapterId: id,
  status: accountStatus,
  memberType,
  roles: z.array(z.strictObject({ role: z.string(), scope })),
  importedPosition: z.null(),
  joinedAt: isoDate.nullable(),
  lastLoginAt: isoDateTime.nullable(),
});
export const memberListSchema = z.strictObject({
  items: z.array(memberSummarySchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});

const meeting = z.strictObject({
  schedule: localized,
  venue: localized,
  address: localized,
  notes: localized.nullable(),
});
const chapterShape = {
  id,
  slug: z.string(),
  name: localized,
  city: localized,
  description: localized,
  foundedAt: isoDate.nullable(),
  meeting: meeting.nullable(),
  status: z.enum(['active', 'inactive']),
  isFictional: z.boolean(),
  imageUrl: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
};
export const chapterSchema = z.strictObject(chapterShape);
export const chapterListSchema = z.array(chapterSchema);
export const chapterDetailSchema = z.strictObject({
  ...chapterShape,
  leaders: z.array(directoryEntrySchema),
  memberCount: z.number().int(),
});

export const personRefListSchema = z.array(personRefSchema);
