import { memberDetailSchema, memberListSchema, directorySchema } from '@db/contracts/foundation';
import { z } from 'zod';

import {
  ApiUnavailableError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  isAppError,
  type AppError,
} from '@/data/errors';
import type { MemberRepository } from '@/data/repositories';
import { currentRequestId, newRequestId, withRequestId } from '@/data/requestId';
import type {
  CurrentMember,
  DirectoryEntry,
  MemberDetail,
  MemberSummary,
  Paginated,
  PendingPhoneChange,
  PersonRef,
  PhoneChangeTicket,
} from '@/domain';
import { clock } from '@/lib/clock';
import { phoneVerificationOn } from '@/lib/phoneVerification';

import { isUuid } from '../dto';
import { toSupabaseError } from '../errors';
import { resizeAvatar } from '../functions';
import { readNames } from '../people';
import { normalizePhone } from '../phone';
import { callRpc, type SupabaseDeps } from '../rpc';
import { loadCurrentMember } from '../session';
import { dataUrlToBlob, removeObjects, uploadObject } from '../storage';

/** The code lives 30 minutes on the hosted project (M4b sets it; the local GoTrue accepts longer). */
const PHONE_CODE_TTL_SECONDS = 1800;
const DEFAULT_PAGE_SIZE = 25;

const phoneSetSchema = z.object({ changed: z.boolean() });

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Two spellings of one number (GoTrue has digits only, SQL a leading +). */
function sameNumber(a: string | null | undefined, b: string): boolean {
  const digits = (value: string) => value.replace(/[^\d]/g, '');
  return !!a && digits(a) === digits(b);
}

/** GoTrue keeps a phone as digits only and the app shows it with a leading `+`. */
function withPlus(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  return digits === '' ? '' : `+${digits}`;
}

interface PendingTicket {
  phone: string;
  expiresAt: string;
}

/**
 * Supabase implementation of `MemberRepository` (M4a.4). `getMe` is the shell's call (M4a.3 wrote
 * `loadCurrentMember`); this file adds the GoTrue phone state to it. Reads and writes go through
 * the `public.*` RPCs; the phone changes through GoTrue and a database trigger copies the confirmed
 * number to `member_private` (the app never writes it).
 */
export function createSupabaseMemberRepository(deps: SupabaseDeps): MemberRepository {
  /** The ticket of the phone change requested in this page load (the code itself is never kept). */
  let ticket: PendingTicket | null = null;

  async function authUser() {
    try {
      const { data } = await deps.client.auth.getUser();
      return data.user ?? null;
    } catch {
      return null;
    }
  }

  /** The member with the GoTrue phone state: a pending number and when the phone was confirmed. */
  async function getMe(): Promise<CurrentMember> {
    const [me, user] = await Promise.all([loadCurrentMember(deps), authUser()]);
    const newPhone = user?.new_phone ? withPlus(user.new_phone) : '';
    let pendingPhone: PendingPhoneChange | null = null;
    if (newPhone) {
      const kept = ticket && ticket.phone === newPhone ? ticket : null;
      pendingPhone = {
        phone: newPhone,
        expiresAt:
          kept?.expiresAt ??
          new Date(clock.now().getTime() + PHONE_CODE_TTL_SECONDS * 1000).toISOString(),
        attemptsLeft: null,
      };
    } else {
      ticket = null;
    }
    const confirmedAt = user?.phone_confirmed_at;
    return {
      ...me,
      private: {
        ...me.private,
        // Verified only while GoTrue still holds this very number: a number saved without a code
        // (member_phone_set) leaves an older confirmation behind that must not vouch for it.
        phoneVerifiedAt:
          me.private.phone && confirmedAt && sameNumber(user?.phone, me.private.phone)
            ? new Date(confirmedAt).toISOString()
            : null,
      },
      pendingPhone,
    };
  }

  async function currentUserId(): Promise<string> {
    const { data } = await deps.client.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw toSupabaseError({ name: 'AuthSessionMissingError', status: 401 });
    return id;
  }

  /** A new avatar goes to Storage first; the profile then stores its path. */
  async function storeAvatar(value: string): Promise<{ path: string | null; uploaded: boolean }> {
    if (/^data:/i.test(value)) {
      const blob = dataUrlToBlob(value);
      const extension = EXTENSIONS[blob.type];
      if (!extension) throw new ValidationError({ file: 'validation.invalid' });
      const path = `${await currentUserId()}/avatar/${newRequestId()}.${extension}`;
      await uploadObject(deps.client, 'avatars', path, blob);
      return { path: await resized(path), uploaded: true };
    }
    // A signed URL is what is on screen: it means "unchanged", it is never stored.
    if (/^(https?:|blob:)/i.test(value)) return { path: null, uploaded: false };
    return { path: value, uploaded: false };
  }

  /**
   * The copy `avatar-resize` makes of an upload. Without the function (switched off or not
   * deployed) the upload itself is kept. Any other refusal removes the upload and is shown.
   */
  async function resized(path: string): Promise<string> {
    try {
      return (await resizeAvatar(deps, path)).path;
    } catch (error) {
      if (error instanceof ApiUnavailableError) return path;
      await removeObjects(deps.client, 'avatars', [path]).catch(() => {});
      throw error;
    }
  }

  async function memberDetail(userId: string): Promise<MemberDetail> {
    if (!isUuid(userId)) throw new NotFoundError('member', userId);
    const dto = await callRpc(
      deps,
      'get_member',
      { p_user_id: userId },
      { entity: { type: 'member', id: userId }, contract: memberDetailSchema },
    );
    const signed = await deps.signer.signPersonRefs(dto);
    const linkedMembers = await linkedNames(signed.linkedMemberIds);
    const { account, private: privateBlock, ...profile } = signed;
    return {
      ...profile,
      account: {
        id: account.id,
        username: privateBlock ? account.username : null,
        status: account.status,
        lastLoginAt: account.lastLoginAt,
        createdAt: account.createdAt,
        mfaEnabled: account.mfaEnabled,
      },
      private: privateBlock
        ? {
            email: privateBlock.email ?? '',
            phone: privateBlock.phone,
            phoneVerifiedAt: null,
            birthDate: privateBlock.birthDate,
            address: privateBlock.address,
            consents: privateBlock.consents,
          }
        : null,
      linkedMembers,
    } as unknown as MemberDetail;
  }

  /** The names of a parent's children, for the ones this reader may see (names only, no detail). */
  async function linkedNames(ids: string[]): Promise<MemberDetail['linkedMembers']> {
    // The names are an extra on the page: failing to read them never blocks the member.
    const names = await readNames(deps, ids).catch(() => new Map<string, PersonRef>());
    return ids.flatMap((id) => {
      const person = names.get(id);
      return person ? [{ ...person, avatarUrl: null }] : [];
    });
  }

  return {
    getMe,

    async updateOwnProfile(input) {
      // The ambient request id is read before the first await, then handed to the RPC again.
      const requestId = currentRequestId();
      const changes: Record<string, unknown> = {};
      if (input.bio !== undefined) changes.bio = input.bio;
      if (input.language !== undefined) changes.language = input.language;
      if (input.privacy !== undefined) changes.privacy = input.privacy;
      let uploadedPath: string | null = null;
      if (input.avatarUrl !== undefined) {
        if (input.avatarUrl === null) {
          changes.avatarUrl = null;
        } else {
          const stored = await storeAvatar(input.avatarUrl);
          if (stored.path !== null) changes.avatarUrl = stored.path;
          if (stored.uploaded) uploadedPath = stored.path;
        }
      }
      if (Object.keys(changes).length === 0) return getMe();
      const write = () =>
        callRpc(deps, 'update_own_profile', { p_changes: changes }, { audited: true });
      try {
        await (requestId ? withRequestId(requestId, write) : write());
      } catch (error) {
        // The upload is not referenced by anything now: remove it (best effort).
        if (uploadedPath)
          await removeObjects(deps.client, 'avatars', [uploadedPath]).catch(() => {});
        throw error;
      }
      return getMe();
    },

    async requestPhoneChange(input) {
      const phone = normalizePhone(input.phone);
      if (!phoneVerificationOn()) {
        // Email code only: SQL validates and saves the number, unverified (member_phone_set).
        await callRpc(deps, 'member_phone_set', { p_phone: phone }, { contract: phoneSetSchema });
        return { phone, expiresAt: clock.nowIso(), attemptsLeft: null, delivery: 'saved' };
      }
      const { error } = await deps.client.auth.updateUser({ phone });
      if (error) throw toSupabaseError(error);
      const next: PhoneChangeTicket = {
        phone,
        expiresAt: new Date(clock.now().getTime() + PHONE_CODE_TTL_SECONDS * 1000).toISOString(),
        attemptsLeft: null,
        delivery: 'sms',
      };
      ticket = { phone, expiresAt: next.expiresAt };
      return next;
    },

    async confirmPhoneChange(input) {
      let phone = ticket?.phone ?? '';
      if (!phone) {
        const user = await authUser();
        phone = user?.new_phone ? withPlus(user.new_phone) : '';
      }
      if (!phone) throw new ValidationError({ code: 'profile.phone.errors.nothingPending' });
      const { error } = await deps.client.auth.verifyOtp({
        phone,
        token: input.code.trim(),
        type: 'phone_change',
      });
      if (error) throw phoneCodeError(toSupabaseError(error));
      ticket = null;
      // The database trigger copied the confirmed number to member_private and audited it.
      return getMe();
    },

    async list(query) {
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const result = await callRpc(
        deps,
        'list_members',
        {
          p_search: query.search?.trim() ? query.search.trim() : null,
          p_chapter_id: query.chapterId ?? null,
          p_role: query.role && query.role !== 'all' ? query.role : null,
          p_member_type: query.memberType && query.memberType !== 'all' ? query.memberType : null,
          p_status: query.status && query.status !== 'all' ? query.status : null,
          p_page: query.page ?? 1,
          p_page_size: pageSize,
        },
        { contract: memberListSchema },
      );
      const signed = await deps.signer.signPersonRefs(result);
      const items = signed.items.map(({ username: _username, ...row }) => row);
      return {
        items: items as unknown as MemberSummary[],
        total: signed.total,
        page: signed.page,
        pageSize: signed.pageSize,
      } satisfies Paginated<MemberSummary>;
    },

    get: (userId) => memberDetail(userId),

    async directory(chapterId) {
      if (!isUuid(chapterId)) throw new NotFoundError('chapter', chapterId);
      const rows = await callRpc(
        deps,
        'directory',
        { p_chapter_id: chapterId },
        { entity: { type: 'chapter', id: chapterId }, contract: directorySchema },
      );
      const signed = await deps.signer.signPersonRefs(rows);
      return signed.map((row): DirectoryEntry => ({
        id: row.id,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        chapterId: row.chapterId,
        position: row.position,
        positionIsDemoData: row.positionIsDemoData,
        isLeader: row.isLeader,
      }));
    },

    async setStatus(input) {
      if (!isUuid(input.userId)) throw new NotFoundError('member', input.userId);
      // First call of the method, so the ambient request id is still the caller's.
      await callRpc(
        deps,
        'set_member_status',
        { p_user_id: input.userId, p_to: input.status, p_reason: input.reason },
        { audited: true, entity: { type: 'member', id: input.userId } },
      );
      return memberDetail(input.userId);
    },

    // In-app messaging is disabled (decision 29): nothing is written or read.
    sendMessage: () => Promise.reject(new ForbiddenError('messaging_disabled')),
    listMyMessages: () => Promise.resolve([]),
    markMessageRead: (messageId) => Promise.reject(new NotFoundError('message', messageId)),
  };
}

/** GoTrue cannot tell a wrong code from an expired one: one message says both. */
function phoneCodeError(error: AppError): AppError {
  if (
    isAppError(error) &&
    error instanceof ValidationError &&
    error.fieldErrors.code === 'common.errors.invalidResetCode'
  ) {
    return new ValidationError({ code: 'profile.phone.errors.invalidOrExpired' });
  }
  return error;
}
