/**
 * `POST resource-download` (signed-in member). `request_resource_download`, called with the caller's
 * own token, is the only decision about who may download. An ordinary file gets a signed URL of the
 * stored object. A ritual is never signed itself: the reader gets a copy with their name on every
 * page, stored for a short time under `_watermarked/<reader id>/`. Whatever fails after the decision
 * answers an error and no URL.
 */
import { z } from 'zod';

import {
  resourceDownloadRequestSchema,
  type ResourceDownloadResponse,
} from '../../contracts/functions.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError } from '../_shared/core/errors.ts';
import { sha256Hex } from '../_shared/core/hmac.ts';
import { normalizeLanguage, pickLocalized } from '../_shared/core/locale.ts';
import { safeFileName } from '../_shared/core/paths.ts';
import { callRpc, takeCounter, type RpcClient } from '../_shared/core/signupCounters.ts';
import { requireUser, type ClaimsVerifier } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';
import { watermarkPdf } from './watermark.ts';

export const BUCKET = 'resources';
export const WATERMARK_PREFIX = '_watermarked';
export const RITUAL_MAX_BYTES = 15 * 1024 * 1024;
export const URL_SECONDS = 60;
const DOWNLOADS_PER_HOUR = 30;
/** A reader's own earlier copies older than this are removed before a new one is made. */
const STALE_COPY_MS = 10 * 60 * 1000;

type Answer<T> = PromiseLike<{ data: T | null; error: unknown }>;

/** What this function uses of a Storage bucket. */
export interface BucketApi {
  createSignedUrl(path: string, expiresIn: number): Answer<{ signedUrl: string }>;
  download(path: string): Answer<Blob>;
  upload(path: string, body: Uint8Array, options: { contentType: string }): Answer<unknown>;
  remove(paths: string[]): Answer<unknown>;
  list(prefix: string, options: { limit: number }): Answer<FileEntry[]>;
}

export interface FileEntry {
  name: string;
  created_at?: string | null;
}

export type ServiceClient = RpcClient & { storage: { from(bucket: string): BucketApi } };

export interface DownloadDeps {
  service: () => ServiceClient;
  /** Acts as the caller, so SQL decides what they may download. */
  user: (req: Request) => RpcClient;
  verify: ClaimsVerifier;
  now?: () => number;
  write?: (line: string) => void;
}

/** Object names the reservation RPC writes; nothing that could leave the bucket or change the URL. */
const objectPath = z
  .string()
  .regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/)
  .refine((path) => !path.startsWith(`${WATERMARK_PREFIX}/`));

const grantSchema = z.looseObject({
  bucket: z.literal(BUCKET),
  path: objectPath,
  fileName: z.string().min(1),
  contentType: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  watermark: z.boolean(),
  reader: z.looseObject({
    id: z.string().min(1),
    displayName: z.looseObject({ en: z.string().nullish(), bg: z.string().nullish() }),
  }),
  requestedAt: z.string().min(1),
});
type Grant = z.infer<typeof grantSchema>;

const sofiaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Sofia',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Inside the local stack `SUPABASE_URL` is the gateway's container name, which no browser can reach;
 * the gateway says which address the caller used. Hosted, the URL is public and stays as it is.
 */
export function publicUrl(signed: string, req: Request): URL {
  const url = new URL(signed);
  const host = req.headers.get('x-forwarded-host');
  if (url.hostname !== 'kong' || !host) return url;
  url.protocol = `${req.headers.get('x-forwarded-proto') ?? 'http'}:`;
  url.hostname = host;
  url.port = req.headers.get('x-forwarded-port') ?? '';
  return url;
}

const failed = () => new EdgeError('edgeErrors.errors.serverError', 500);

async function signed(
  bucket: BucketApi,
  path: string,
  fileName: string,
  req: Request,
): Promise<string> {
  const { data, error } = await bucket.createSignedUrl(path, URL_SECONDS);
  if (error || !data) throw new EdgeError('edgeErrors.errors.fileMissing', 404);
  const url = publicUrl(data.signedUrl, req);
  // Added here, not by the client library, so any character of the name is encoded.
  url.searchParams.set('download', safeFileName(fileName));
  return url.toString();
}

async function removeStaleCopies(bucket: BucketApi, folder: string, now: number) {
  const { data, error } = await bucket.list(folder, { limit: 100 });
  if (error || !data) throw new Error('list');
  const stale = data
    .filter((file) => file.created_at && Date.parse(file.created_at) < now - STALE_COPY_MS)
    .map((file) => `${folder}/${file.name}`);
  if (stale.length > 0) await bucket.remove(stale);
}

/** The reader's copy: the bytes of the stored ritual with their name on every page. */
async function ritualCopy(
  bucket: BucketApi,
  grant: Grant,
  readerName: string,
): Promise<Uint8Array> {
  const notPdf = () => new EdgeError('edgeErrors.errors.ritualNotPdf', 422);
  const tooLarge = () => new EdgeError('edgeErrors.errors.ritualTooLarge', 413);
  if (grant.contentType !== 'application/pdf') throw notPdf();
  if (grant.fileSize > RITUAL_MAX_BYTES) throw tooLarge();
  const { data, error } = await bucket.download(grant.path);
  if (error || !data) throw new EdgeError('edgeErrors.errors.fileMissing', 404);
  if (data.size > RITUAL_MAX_BYTES) throw tooLarge();
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw notPdf();
  const code = (await sha256Hex(`${grant.reader.id}${grant.requestedAt}`)).slice(0, 8);
  try {
    return await watermarkPdf(bytes, {
      name: readerName,
      date: sofiaDate.format(new Date(grant.requestedAt)),
      code,
      readerId: grant.reader.id,
      requestedAt: grant.requestedAt,
    });
  } catch {
    throw new EdgeError('edgeErrors.errors.ritualUnreadable', 422);
  }
}

export function resourceDownloadHandler(env: Env, deps: DownloadDeps) {
  const now = deps.now ?? Date.now;
  return handle(
    {
      name: 'resource-download',
      methods: ['POST'],
      origins: allowedOrigins(env),
      schema: resourceDownloadRequestSchema,
      ...(deps.write && { write: deps.write }),
    },
    async ({ req, body, log }): Promise<ResourceDownloadResponse> => {
      const { userId } = await requireUser(req, deps.verify);
      let config: Config;
      let service: ServiceClient;
      try {
        config = loadConfig(env);
        service = deps.service();
      } catch {
        log.error('configuration_invalid');
        throw new EdgeError('edgeErrors.errors.notConfigured', 503);
      }
      if (!config.CODE_HMAC_PEPPER) throw new EdgeError('edgeErrors.errors.notConfigured', 503);
      await takeCounter(
        service,
        config.CODE_HMAC_PEPPER,
        { kind: 'fn_user', subject: userId, max: DOWNLOADS_PER_HOUR, unit: 'hour' },
        now,
      );

      const parsed = grantSchema.safeParse(
        await callRpc(deps.user(req), 'request_resource_download', { p_id: body.resourceId }),
      );
      if (!parsed.success) {
        log.error('grant_unexpected');
        throw failed();
      }
      const grant = parsed.data;
      const bucket = service.storage.from(BUCKET);
      const answer = {
        fileName: grant.fileName,
        requestedAt: grant.requestedAt,
      };

      if (!grant.watermark) {
        return {
          ...answer,
          url: await signed(bucket, grant.path, grant.fileName, req),
          contentType: grant.contentType,
          fileSize: grant.fileSize,
          watermarkedFor: null,
        };
      }

      const folder = `${WATERMARK_PREFIX}/${userId}`;
      // Best effort: the hourly sweep removes what stays behind.
      await removeStaleCopies(bucket, folder, now()).catch(() => log.warn('cleanup_failed'));
      const watermarkedFor = {
        en: pickLocalized(grant.reader.displayName, 'en'),
        bg: pickLocalized(grant.reader.displayName, 'bg'),
      };
      const language = normalizeLanguage(
        await callRpc(service, 'service_member_language', { p_user_id: userId }),
      );
      const copy = await ritualCopy(bucket, grant, watermarkedFor[language]);
      const path = `${folder}/${crypto.randomUUID()}.pdf`;
      const stored = await bucket.upload(path, copy, { contentType: 'application/pdf' });
      if (stored.error) {
        log.error('copy_not_stored');
        throw failed();
      }
      return {
        ...answer,
        url: await signed(bucket, path, grant.fileName, req),
        contentType: 'application/pdf',
        fileSize: copy.byteLength,
        watermarkedFor,
      };
    },
  );
}
