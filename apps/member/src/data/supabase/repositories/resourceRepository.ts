import { z } from 'zod';

import { resourceDownloadResponseSchema } from '@db/contracts/functions';
import { resourceListSchema, resourceViewSchema } from '@db/contracts/resources';

import { NetworkError, NotFoundError, ServiceError, ValidationError } from '@/data/errors';
import type { ResourceRepository } from '@/data/repositories';
import { currentRequestId, deriveRequestId, withRequestId } from '@/data/requestId';
import { FILE_TYPES, type FileType, type ResourceInput, type ResourceView } from '@/domain';

import { isUuid } from '../dto';
import { fetchAllPages } from '../paging';
import { callRpc, type SupabaseDeps } from '../rpc';
import { effectiveUploadLimit } from '../storage';
import { invokeFunction } from '../functions';
import { fileTooLargeError, toSupabaseError } from '../errors';
import type { AppError } from '@/data/errors';

type ResourceDto = z.output<typeof resourceViewSchema>;

/** `list_resources` pages hold at most 100 rows (default 50); a list collects at most 1000. */
const PAGE_SIZE = 50;
const MAX_RESOURCES = 1000;
const MIB = 1024 * 1024;

/** The `{ uploadId, bucket, path, expiresAt }` of `begin_resource_upload`. */
const uploadReservationSchema = z.strictObject({
  uploadId: z.string(),
  bucket: z.string(),
  path: z.string(),
  expiresAt: z.string(),
});

/** The content type Storage and SQL accept for each file type (`internal.resource_mime_ok`). */
const CONTENT_TYPES: Readonly<Record<FileType, string>> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  zip: 'application/zip',
  mp4: 'video/mp4',
  txt: 'text/plain',
};

/** The file type from the extension of the name (jpeg counts as jpg); null when not accepted. */
function fileTypeOf(fileName: string): FileType | null {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return null;
  const extension = fileName.slice(dot + 1).toLowerCase();
  const normalised = extension === 'jpeg' ? 'jpg' : extension;
  return (FILE_TYPES as readonly string[]).includes(normalised) ? (normalised as FileType) : null;
}

/** The input as `create_resource` and `update_resource` take it (exactly the keys SQL reads). */
function payload(
  input: ResourceInput,
  hints: { fileName: string; fileType: FileType; fileSize: number } | null,
): Record<string, unknown> {
  return {
    translations: input.translations,
    category: input.category,
    language: input.language,
    fileType: hints?.fileType ?? input.fileType,
    fileName: hints?.fileName ?? input.fileName,
    fileSize: hints?.fileSize ?? input.fileSize,
    version: input.version,
    chapterId: input.chapterId,
    visibility: input.visibility,
  };
}

/**
 * The typed error of a failed upload. Storage answers an oversized body with HTTP 400 and
 * `statusCode: '413'`, which the shared mapper reads as a refusal, so the 413 is recognised here.
 */
export function storageUploadError(error: unknown, path: string, maxMb: number): AppError {
  const code = (error as { statusCode?: unknown } | null)?.statusCode;
  if (String(code) === '413') return fileTooLargeError(maxMb);
  return toSupabaseError(error, { type: 'file', id: path }, { maxUploadMb: maxMb });
}

/**
 * Supabase implementation of `ResourceRepository` (M4a.8). Reads go through `list_resources` and
 * `get_resource`. A file is written in three steps: `begin_resource_upload` reserves a path, the
 * browser uploads to the private `resources` bucket (insert only: it can never read it back), and
 * `create_resource` or `update_resource` claims the reservation. Downloads go through the
 * `resource-download` function only; the browser never asks for a file URL itself.
 */
export function createSupabaseResourceRepository(deps: SupabaseDeps): ResourceRepository {
  async function toView(dto: ResourceDto): Promise<ResourceView> {
    return deps.signer.signPersonRefs<ResourceView>(dto);
  }

  async function load(resourceId: string): Promise<ResourceDto> {
    if (!isUuid(resourceId)) throw new NotFoundError('resource', resourceId);
    return callRpc(
      deps,
      'get_resource',
      { p_id: resourceId },
      { entity: { type: 'resource', id: resourceId }, contract: resourceViewSchema },
    );
  }

  /** Checks the picked file and reserves, then uploads it. Returns the reservation and the hints. */
  async function storeFile(file: File, input: ResourceInput) {
    const fileName = file.name.trim();
    const fileType = fileTypeOf(fileName);
    if (!fileType) {
      throw new ValidationError({ file: 'resources.errors.unknownExtension' });
    }
    const limit = effectiveUploadLimit('resources');
    // Refused before a reservation is made, so a file that cannot be stored costs nothing.
    if (file.size > limit) throw fileTooLargeError(Math.floor(limit / MIB));
    const reservation = await callRpc(
      deps,
      'begin_resource_upload',
      {
        p_chapter_id: input.chapterId,
        p_file_name: fileName,
        p_file_type: fileType,
        p_file_size: file.size,
      },
      { contract: uploadReservationSchema },
    );
    // A failed upload leaves the reservation: it expires in an hour (M4b sweeps the leftovers).
    const { error } = await deps.client.storage
      .from('resources')
      .upload(reservation.path, file, { upsert: false, contentType: CONTENT_TYPES[fileType] });
    if (error) throw storageUploadError(error, reservation.path, Math.floor(limit / MIB));
    return { uploadId: reservation.uploadId, hints: { fileName, fileType, fileSize: file.size } };
  }

  async function command(name: string, resourceId: string): Promise<ResourceView> {
    if (!isUuid(resourceId)) throw new NotFoundError('resource', resourceId);
    const dto = await callRpc(
      deps,
      name,
      { p_id: resourceId },
      {
        audited: true,
        entity: { type: 'resource', id: resourceId },
        contract: resourceViewSchema,
      },
    );
    return toView(dto);
  }

  const repository: ResourceRepository = {
    async list(query = {}) {
      const args: Record<string, unknown> = {};
      if (query.category && query.category !== 'all') args.p_category = query.category;
      if (query.language && query.language !== 'all') args.p_language = query.language;
      const search = query.search?.trim();
      if (search) args.p_search = search;
      if (query.scope && query.scope !== 'all') args.p_scope = query.scope;
      if (query.chapterId) args.p_chapter_id = query.chapterId;
      if (query.includeArchived) args.p_include_archived = true;
      const items = await fetchAllPages(
        (request) =>
          callRpc(
            deps,
            'list_resources',
            { ...args, p_page: request.page, p_page_size: request.pageSize },
            { contract: resourceListSchema },
          ),
        { pageSize: PAGE_SIZE, maxItems: MAX_RESOURCES },
      );
      return Promise.all(items.map(toView));
    },

    async get(resourceId) {
      return toView(await load(resourceId));
    },

    async create(input, file) {
      // The request id is read before the first await.
      const base = currentRequestId();
      if (!file) throw new ValidationError({ fileName: 'resources.errors.fileRequired' });
      const { uploadId, hints } = await storeFile(file, input);
      const write = () =>
        callRpc(
          deps,
          'create_resource',
          { p_upload_id: uploadId, p_input: payload(input, hints) },
          { audited: true, contract: resourceViewSchema },
        );
      const dto = await (base ? withRequestId(deriveRequestId(base, 'create'), write) : write());
      return toView(dto);
    },

    async update(resourceId, input, file) {
      const base = currentRequestId();
      if (!isUuid(resourceId)) throw new NotFoundError('resource', resourceId);
      const stored = file ? await storeFile(file, input) : null;
      const write = () =>
        callRpc(
          deps,
          'update_resource',
          {
            p_id: resourceId,
            p_input: payload(input, stored?.hints ?? null),
            p_upload_id: stored?.uploadId ?? null,
          },
          {
            audited: true,
            entity: { type: 'resource', id: resourceId },
            contract: resourceViewSchema,
          },
        );
      const id = base && stored ? deriveRequestId(base, 'update') : base;
      const dto = await (id ? withRequestId(id, write) : write());
      return toView(dto);
    },

    archive: (resourceId) => command('archive_resource', resourceId),
    restore: (resourceId) => command('restore_resource', resourceId),

    async download(resourceId) {
      if (!isUuid(resourceId)) throw new NotFoundError('resource', resourceId);
      const response = await invokeFunction(
        deps,
        'resource-download',
        { resourceId },
        resourceDownloadResponseSchema,
      );
      return {
        resourceId,
        fileName: response.fileName,
        fileSize: response.fileSize,
        requestedAt: response.requestedAt,
        watermarkedFor: response.watermarkedFor,
        simulated: false,
        url: response.url,
      };
    },

    async readFile(resourceId) {
      // The same ticket as a download (so the same decision, count, audit and watermark); only
      // what is done with the URL differs. No raw storage path is ever asked for.
      const ticket = await repository.download(resourceId);
      if (!ticket.url) throw new NetworkError('The download answer carried no URL');
      let response: Response;
      try {
        response = await fetch(ticket.url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      } catch {
        throw new NetworkError('The file could not be fetched');
      }
      if (!response.ok) throw new ServiceError('common.errors.network');
      return { ticket, bytes: await response.arrayBuffer() };
    },
  };
  return repository;
}
