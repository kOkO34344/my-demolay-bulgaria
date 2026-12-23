import type { Session as AuthSession } from '@supabase/supabase-js';

import { currentMemberSchema, subjectSchema } from '@db/contracts/foundation';
import { parentChildrenSchema } from '@db/contracts/people';
import type { Database } from '@db/generated/database.types';

import { toIsoDateTime } from './dto';
import { toSupabaseError } from './errors';
import { callRpc, type SupabaseDeps } from './rpc';
import type {
  CurrentMember,
  RoleAssignment,
  Scope,
  Session,
  SpecialAssignment,
  Subject,
} from '@/domain';

// ---- session events --------------------------------------------------------------------------

/**
 * What the session layer tells the rest of the app: the user signed out (here or in another tab),
 * the account was locked while a token was still live, or the token was refreshed (a refresh for a
 * different user id means somebody else is now signed in). M4a.5 adds the repository method that
 * wraps `subscribeSessionEvents`; the signed-URL cache listens to it too.
 */
export type SessionEvent =
  { type: 'signed_out' } | { type: 'account_inactive' } | { type: 'refreshed'; userId: string };

type SessionListener = (event: SessionEvent) => void;
const listeners = new Set<SessionListener>();

export function emitSessionEvent(event: SessionEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.error('session listener failed', error);
    }
  }
}

/** Subscribes to session events; returns the unsubscribe function. */
export function subscribeSessionEvents(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ---- JWT helpers -----------------------------------------------------------------------------

/** The payload of a JWT, or null when it is not one. Claims are display hints, never decisions. */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
    const parsed: unknown = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0))),
    );
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// ---- own rows of the two assignment views ----------------------------------------------------

type RoleRow = Database['public']['Views']['role_assignments_v']['Row'];
type SpecialRow = Database['public']['Views']['special_assignments_v']['Row'];

function toScope(level: string, chapterIds: string[] | null): Scope {
  return {
    level: level as Scope['level'],
    ...(chapterIds && chapterIds.length > 0 ? { chapterIds } : {}),
  };
}

export function toRoleAssignment(row: RoleRow): RoleAssignment {
  return {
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
  };
}

/** SQL stores no approver (decision 31): an empty id stands for "none" (the type wants a string). */
export function toSpecialAssignment(row: SpecialRow): SpecialAssignment {
  return {
    id: row.id,
    userId: row.user_id,
    permission: row.permission as SpecialAssignment['permission'],
    scope: toScope(row.scope_level, row.chapter_ids),
    startsAt: toIsoDateTime(row.starts_at),
    endsAt: toIsoDateTime(row.ends_at),
    reason: row.reason ?? '',
    approverId: '',
    createdBy: row.assigned_by ?? '',
    createdAt: toIsoDateTime(row.created_at),
    revokedAt: row.revoked_at ? toIsoDateTime(row.revoked_at) : null,
    revokedBy: row.revoked_by,
    revokeReason: row.revoked_reason,
  };
}

const ROLE_COLUMNS =
  'id, user_id, role, scope_level, chapter_ids, member_chapter_id, source, mapping_id, assigned_by, reason, started_at, ended_at, ended_by, ended_reason, created_at';
const SPECIAL_COLUMNS =
  'id, user_id, permission, scope_level, chapter_ids, member_chapter_id, starts_at, ends_at, assigned_by, reason, revoked_at, revoked_by, revoked_reason, created_at';

/** The signed-in user's own open role rows (RLS may show more to readers; the filter is explicit). */
export async function readOwnRoleAssignments(
  deps: SupabaseDeps,
  userId: string,
): Promise<RoleAssignment[]> {
  const { data, error } = await deps.client
    .from('role_assignments_v')
    .select(ROLE_COLUMNS)
    .eq('user_id', userId)
    .is('ended_at', null)
    .order('started_at', { ascending: true });
  if (error) throw toSupabaseError(error);
  return (data ?? []).map((row) => toRoleAssignment(row));
}

/** The user's own special assignments that are not revoked. */
export async function readOwnSpecialAssignments(
  deps: SupabaseDeps,
  userId: string,
): Promise<SpecialAssignment[]> {
  const { data, error } = await deps.client
    .from('special_assignments_v')
    .select(SPECIAL_COLUMNS)
    .eq('user_id', userId)
    .is('revoked_at', null)
    .order('starts_at', { ascending: true });
  if (error) throw toSupabaseError(error);
  return (data ?? []).map((row) => toSpecialAssignment(row));
}

// ---- the current member ----------------------------------------------------------------------

const isStoragePath = (value: string): boolean => !/^(https?:|data:|blob:)/i.test(value);

/**
 * `get_me` as the app's `CurrentMember`: the own restricted fields, the avatar path signed, and for
 * parents the children by name with the parent-consent flag (`my_parent_children`: a parent still
 * waiting for approval sees the child who named them, so the consent step is reachable).
 * `pendingPhone` is read from GoTrue by the member item (M4a.4); here it is null.
 */
export async function loadCurrentMember(deps: SupabaseDeps): Promise<CurrentMember> {
  const me = await callRpc(deps, 'get_me', {}, { contract: currentMemberSchema });
  const linked =
    me.memberType === 'parent'
      ? await callRpc(deps, 'my_parent_children', {}, { contract: parentChildrenSchema })
      : [];
  const [avatarUrl] = await signAvatar(deps, [me.avatarUrl]);
  const { account, private: privateBlock, ...profile } = me;
  return {
    ...profile,
    avatarUrl,
    account: {
      id: account.id,
      username: account.username,
      status: account.status,
      lastLoginAt: account.lastLoginAt,
      createdAt: account.createdAt,
      mfaEnabled: account.mfaEnabled,
    },
    private: {
      // SQL's email is null until the first confirmed address is synced; the type wants a string.
      email: privateBlock.email ?? '',
      phone: privateBlock.phone,
      phoneVerifiedAt: null,
      birthDate: privateBlock.birthDate,
      address: privateBlock.address,
      consents: privateBlock.consents,
    },
    pendingPhone: null,
    linkedMembers: linked.map((child) => ({
      id: child.id,
      displayName: child.displayName,
      parentConsent: child.parentConsent,
    })),
  } as unknown as CurrentMember;
}

async function signAvatar(
  deps: SupabaseDeps,
  paths: Array<string | null>,
): Promise<Array<string | null>> {
  const toSign = paths.filter((p): p is string => p !== null && isStoragePath(p));
  const signed: Map<string, string | null> =
    toSign.length > 0
      ? await deps.signer.signMany('avatars', toSign)
      : new Map<string, string | null>();
  return paths.map((path) => {
    if (path === null) return null;
    return isStoragePath(path) ? (signed.get(path) ?? null) : path;
  });
}

type SubjectDto = (typeof subjectSchema)['_output'];

/** The SQL subject as the app's `Subject` (a missing approver is an empty id, decision 31). */
function toSubject(dto: SubjectDto): Subject {
  return {
    userId: dto.userId,
    memberType: dto.memberType,
    accountStatus: dto.accountStatus,
    homeChapterId: dto.homeChapterId,
    linkedMemberIds: dto.linkedMemberIds,
    roles: dto.roles as Subject['roles'],
    specialAssignments: dto.specialAssignments.map((sa) => ({
      ...sa,
      permission: sa.permission as SpecialAssignment['permission'],
      approverId: sa.approverId ?? '',
      createdBy: sa.createdBy ?? '',
    })),
  };
}

// ---- session assembly ------------------------------------------------------------------------

/**
 * Builds the app's `Session` from the GoTrue session and the database, in parallel: `my_subject`
 * (what policy checks run on), `get_me` (the own profile) and the user's own open rows of the two
 * assignment views. The JWT claims `app_status` and `app_member_type` are never read for
 * decisions; the subject comes from SQL.
 */
export async function assembleSession(
  deps: SupabaseDeps,
  authSession: AuthSession,
): Promise<Session> {
  const userId = authSession.user.id;
  const [subject, member, assignments, specialAssignments] = await Promise.all([
    callRpc(deps, 'my_subject', {}, { contract: subjectSchema }),
    loadCurrentMember(deps),
    readOwnRoleAssignments(deps, userId),
    readOwnSpecialAssignments(deps, userId),
  ]);

  const iat = decodeJwtPayload(authSession.access_token)?.iat;
  const issuedAt = typeof iat === 'number' ? iat * 1000 : Date.now();
  const expiresAt = authSession.expires_at ? authSession.expires_at * 1000 : null;

  return {
    user: {
      id: member.account.id,
      username: member.account.username,
      status: member.account.status,
      lastLoginAt: member.account.lastLoginAt,
      createdAt: member.account.createdAt,
      mfaEnabled: false,
    },
    member,
    assignments,
    specialAssignments,
    subject: toSubject(subject),
    demo: { enabled: false, override: null },
    issuedAt: toIsoDateTime(issuedAt),
    expiresAt: expiresAt === null ? null : toIsoDateTime(expiresAt),
  };
}
