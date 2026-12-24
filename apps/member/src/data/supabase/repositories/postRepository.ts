import type { z } from 'zod';

import { subjectSchema } from '@db/contracts/foundation';
import {
  announcementViewDbSchema,
  postListDbSchema,
  relatedPostsDbSchema,
} from '@db/contracts/content';

import { ApiUnavailableError, NotFoundError, ValidationError } from '@/data/errors';
import type { PostRepository } from '@/data/repositories';
import { currentRequestId, deriveRequestId, newRequestId, withRequestId } from '@/data/requestId';
import type {
  AnnouncementFeedQuery,
  AnnouncementInput,
  AnnouncementView,
  ManagedAnnouncementQuery,
  PostPhoto,
  Subject,
  SpecialAssignment,
} from '@/domain';
import { isManagedPost } from '@/domain/rules/announcements';

import { isUuid } from '../dto';
import { fetchAllPages } from '../paging';
import { callRpc, type SupabaseDeps } from '../rpc';
import { cleanPhoto } from '../functions';
import { dataUrlToBlob, removeObjects, uploadObject } from '../storage';

type PostDto = z.output<typeof announcementViewDbSchema>;
type PhotoDto = PostDto['photos'][number];

/** `list_posts` pages hold at most 100 rows; a list never collects more than 500 posts. */
const PAGE_SIZE = 100;
const MAX_POSTS = 500;

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** The keys of `list_posts`; any other key is `PT422 validation.invalid`, so only these are sent. */
function listQuery(
  query: AnnouncementFeedQuery | ManagedAnnouncementQuery,
  base: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  const record = query as Record<string, unknown>;
  for (const key of [
    'feed',
    'status',
    'scope',
    'chapterId',
    'unreadOnly',
    'pinnedOnly',
    'authoredByMe',
    'awaitingMyReview',
  ]) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') out[key] = value;
  }
  const search = typeof record.search === 'string' ? record.search.trim() : '';
  if (search !== '') out.search = search;
  return out;
}

/** The SQL subject as the app's `Subject` (a missing approver is an empty id, decision 31). */
function toSubject(dto: z.output<typeof subjectSchema>): Subject {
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

/** The photo as the database wants it: a saved photo keeps its id and path. */
function savedPhoto(photo: PostPhoto): Record<string, unknown> {
  return {
    id: photo.id,
    storagePath: photo.storagePath,
    width: photo.width,
    height: photo.height,
    alt: photo.alt,
  };
}

/**
 * Supabase implementation of `PostRepository` (M4a.6). Reads go through `list_posts`, `get_post`
 * and `get_related_posts`; photos are objects in the private `post-photos` bucket, shown through
 * signed URLs (`src`), and stay in `storagePath` on the view so a save recognises them.
 */
export function createSupabasePostRepository(deps: SupabaseDeps): PostRepository {
  /** DTO to the app's view: signed avatars of the people, signed URLs of the photos. */
  async function toView(dto: PostDto): Promise<AnnouncementView> {
    const withPeople = await deps.signer.signPersonRefs(dto);
    const signed = await deps.signer.signMany(
      'post-photos',
      withPeople.photos.map((photo) => photo.storagePath),
    );
    const photos = withPeople.photos.map((photo: PhotoDto): PostPhoto => ({
      id: photo.id,
      // A path the reader cannot sign has no URL; the screens skip a photo without one.
      src: signed.get(photo.storagePath) ?? '',
      storagePath: photo.storagePath,
      width: photo.width,
      height: photo.height,
      alt: photo.alt,
    }));
    const attachments = withPeople.attachments.map(({ id, name, fileType, size }) => ({
      id,
      name,
      fileType,
      size,
    }));
    return { ...withPeople, photos, attachments } as unknown as AnnouncementView;
  }

  async function listAll(
    query: Record<string, unknown>,
    limit: number | undefined,
  ): Promise<PostDto[]> {
    if (limit !== undefined && limit <= PAGE_SIZE) {
      const result = await callRpc(
        deps,
        'list_posts',
        { p_query: { ...query, limit, page: 1, pageSize: limit } },
        { contract: postListDbSchema },
      );
      return result.items;
    }
    const items = await fetchAllPages(
      (request) =>
        callRpc(
          deps,
          'list_posts',
          { p_query: { ...query, page: request.page, pageSize: request.pageSize } },
          { contract: postListDbSchema },
        ),
      {
        pageSize: PAGE_SIZE,
        maxItems: limit === undefined ? MAX_POSTS : Math.min(limit, MAX_POSTS),
      },
    );
    return items;
  }

  async function loadPost(postId: string): Promise<PostDto> {
    if (!isUuid(postId)) throw new NotFoundError('announcement', postId);
    return callRpc(
      deps,
      'get_post',
      { p_id: postId },
      { entity: { type: 'announcement', id: postId }, contract: announcementViewDbSchema },
    );
  }

  /** An audited command on one post (`submit_post`, `publish_post`, …). */
  async function command(
    name: string,
    postId: string,
    extra: Record<string, unknown> = {},
  ): Promise<AnnouncementView> {
    if (!isUuid(postId)) throw new NotFoundError('announcement', postId);
    const dto = await callRpc(
      deps,
      name,
      { p_id: postId, ...extra },
      {
        audited: true,
        entity: { type: 'announcement', id: postId },
        contract: announcementViewDbSchema,
      },
    );
    return toView(dto);
  }

  /** The text of the post without photos (`create_post` takes none) and with a clean key set. */
  function payload(input: AnnouncementInput, photos: unknown[]): Record<string, unknown> {
    return {
      translations: input.translations,
      audience: input.audience,
      pinned: input.pinned,
      attachments: input.attachments.map(({ id, name, fileType, size }) => ({
        id,
        name,
        fileType,
        size,
      })),
      relatedIds: input.relatedIds,
      photos,
      publicMirror: input.publicMirror,
    };
  }

  /**
   * Uploads the photos that are still data URLs and returns the list `update_post` takes, with
   * the paths this call wrote (to clean up if the update fails). A saved photo keeps its id and
   * path and is never uploaded again.
   */
  async function storePhotos(
    postId: string,
    photos: readonly PostPhoto[],
  ): Promise<{ list: Array<Record<string, unknown>>; uploaded: string[] }> {
    const list: Array<Record<string, unknown>> = [];
    const uploaded: string[] = [];
    try {
      for (const [index, photo] of photos.entries()) {
        if (photo.storagePath) {
          list.push(savedPhoto(photo));
          continue;
        }
        if (!/^data:/i.test(photo.src)) {
          throw new ValidationError({ [`photos.${index}`]: 'messages.validation.photoInvalid' });
        }
        const blob = dataUrlToBlob(photo.src);
        const extension = EXTENSIONS[blob.type];
        if (!extension) {
          throw new ValidationError({ [`photos.${index}`]: 'messages.validation.photoInvalid' });
        }
        const id = newRequestId();
        const original = `${postId}/${id}.${extension}`;
        await uploadObject(deps.client, 'post-photos', original, blob);
        // The copy without EXIF or GPS data (avatar-resize); it removes the original. Without the
        // function the upload is kept (the browser has already re-encoded it); another refusal removes it.
        let path = original;
        let size = { width: photo.width, height: photo.height };
        try {
          const copy = await cleanPhoto(deps, 'post-photos', original);
          path = copy.path;
          size = { width: copy.width, height: copy.height };
        } catch (error) {
          if (!(error instanceof ApiUnavailableError)) {
            await removeObjects(deps.client, 'post-photos', [original]).catch(() => undefined);
            throw error;
          }
        }
        uploaded.push(path);
        list.push({
          id,
          storagePath: path,
          width: size.width,
          height: size.height,
          alt: photo.alt,
        });
      }
    } catch (error) {
      await removeObjects(deps.client, 'post-photos', uploaded).catch(() => undefined);
      throw error;
    }
    return { list, uploaded };
  }

  /** Writes the post's photos and attachments with `update_post` (the second audited call). */
  async function writePhotos(
    postId: string,
    input: AnnouncementInput,
    expected: string,
    requestId: string | null,
    previous: readonly PhotoDto[],
  ): Promise<AnnouncementView> {
    const { list, uploaded } = await storePhotos(postId, input.photos);
    const write = () =>
      callRpc(
        deps,
        'update_post',
        {
          p_id: postId,
          p_input: payload(input, list),
          p_expected_updated_at: expected,
        },
        {
          audited: true,
          entity: { type: 'announcement', id: postId },
          contract: announcementViewDbSchema,
        },
      );
    let dto: PostDto;
    try {
      dto = await (requestId ? withRequestId(requestId, write) : write());
    } catch (error) {
      await removeObjects(deps.client, 'post-photos', uploaded).catch(() => undefined);
      throw error;
    }
    // Photos the author removed lose their object too (best effort; M4b sweeps orphans).
    const kept = new Set(list.map((photo) => photo.storagePath as string));
    const removed = previous.map((photo) => photo.storagePath).filter((path) => !kept.has(path));
    await removeObjects(deps.client, 'post-photos', removed).catch(() => undefined);
    return toView(dto);
  }

  return {
    async list(query = {}) {
      // Only a `feed` keeps the list to published posts, so the feed key is always sent.
      const feedQuery = listQuery(query, { feed: query.feed ?? 'all' });
      const items = await listAll(feedQuery, query.limit);
      return Promise.all(items.map(toView));
    },

    async listManaged(query = {}) {
      const [items, subjectDto] = await Promise.all([
        listAll(listQuery(query, {}), undefined),
        callRpc(deps, 'my_subject', {}, { contract: subjectSchema }),
      ]);
      const subject = toSubject(subjectDto);
      const views = await Promise.all(items.map(toView));
      return views.filter((post) => isManagedPost(subject, post));
    },

    async get(postId) {
      return toView(await loadPost(postId));
    },

    async getRelated(postId) {
      if (!isUuid(postId)) throw new NotFoundError('announcement', postId);
      const items = await callRpc(
        deps,
        'get_related_posts',
        { p_id: postId },
        { entity: { type: 'announcement', id: postId }, contract: relatedPostsDbSchema },
      );
      return Promise.all(items.map(toView));
    },

    async create(input, options) {
      const base = currentRequestId();
      // The first call is audited and reads the ambient request id before any await.
      const created = await callRpc(
        deps,
        'create_post',
        { p_input: payload({ ...input, attachments: [] }, []) },
        { audited: true, contract: announcementViewDbSchema },
      );
      options?.onDraft?.(created.id);
      if (input.photos.length === 0 && input.attachments.length === 0) return toView(created);
      const second = base ? deriveRequestId(base, 'photos') : null;
      return writePhotos(created.id, input, created.updatedAt, second, []);
    },

    async update(postId, input, options) {
      if (!isUuid(postId)) throw new NotFoundError('announcement', postId);
      const base = currentRequestId();
      const before = await loadPost(postId);
      const expected = options?.expectedUpdatedAt ?? before.updatedAt;
      return writePhotos(postId, input, expected, base, before.photos);
    },

    submit: (postId) => command('submit_post', postId),
    withdraw: (postId) => command('withdraw_post', postId),
    publish: (postId) => command('publish_post', postId),
    returnToDraft: (postId, note) => command('return_post', postId, { p_note: note }),
    archive: (postId) => command('archive_post', postId),
    restore: (postId) => command('restore_post', postId),
    approvePublic: (postId) => command('approve_post_public', postId),

    async markRead(postId) {
      if (!isUuid(postId)) throw new NotFoundError('announcement', postId);
      await callRpc(
        deps,
        'mark_post_read',
        { p_id: postId },
        { entity: { type: 'announcement', id: postId } },
      );
    },
  };
}
