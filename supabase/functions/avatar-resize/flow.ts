/**
 * `POST avatar-resize` (signed-in member). Turns a picture the caller uploaded under their own folder
 * into a square copy of at most 512 pixels with no EXIF or GPS data, then removes the original
 * (decision 14). The app stores the returned path with `update_own_profile`.
 */
import { avatarResizeRequestSchema, type AvatarResizeResponse } from '../../contracts/functions.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError } from '../_shared/core/errors.ts';
import { isEventImagePath, isOwnAvatarPath, isPostPhotoPath } from '../_shared/core/paths.ts';
import { takeCounter, type RpcClient } from '../_shared/core/signupCounters.ts';
import { requireUser, type ClaimsVerifier } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';
import type { Codecs } from './codecs.ts';
import { fitThumbnail, uprightAny } from './photo.ts';
import {
  imageSize,
  jpegOrientation,
  sniff,
  squareThumbnail,
  upright,
  type Raster,
} from './image.ts';

export const BUCKET = 'avatars';
/** The bucket's own limit. */
export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_PIXELS = 16_000_000;
export const LONGEST_SIDE = 512;
const UPLOADS_PER_HOUR = 10;
/** Event and post photos keep their whole picture; the bucket limits are 2 MiB (events) and 3 MiB (posts). */
export const PHOTO_LONGEST_SIDE = 1600;
const PHOTO_BUCKET_LIMITS = { 'event-images': 2 * 1024 * 1024, 'post-photos': 3 * 1024 * 1024 };
const PHOTOS_PER_HOUR = 60;

type Answer<T> = PromiseLike<{ data: T | null; error: unknown }>;

/** What this function uses of a Storage bucket. */
export interface BucketApi {
  download(path: string): Answer<Blob>;
  upload(path: string, body: Uint8Array, options: { contentType: string }): Answer<unknown>;
  remove(paths: string[]): Answer<unknown>;
}

export interface StorageClient {
  storage: { from(bucket: string): BucketApi };
}

export interface AvatarDeps {
  service: () => RpcClient & StorageClient;
  /** Acts as the caller: the bucket's policy decides whether they may read the picture. */
  user: (req: Request) => StorageClient;
  codecs: Codecs;
  verify: ClaimsVerifier;
  now?: () => number;
  write?: (line: string) => void;
}

async function resize(bytes: Uint8Array, codecs: Codecs, mode: 'square' | 'fit' = 'square') {
  const unreadable = () => new EdgeError('edgeErrors.errors.imageUnreadable', 422);
  const format = sniff(bytes);
  if (!format) throw new EdgeError('edgeErrors.errors.imageUnsupported', 415);
  const size = imageSize(bytes, format);
  if (!size) throw unreadable();
  // Before decoding: a small file can describe a picture that would fill the memory.
  if (size.width * size.height > MAX_PIXELS) {
    throw new EdgeError('edgeErrors.errors.imageTooLarge', 413);
  }
  const orientation = format === 'jpeg' ? jpegOrientation(bytes) : 1;
  let raster: Raster;
  try {
    const decoded = await codecs.decode(format, bytes);
    raster =
      mode === 'square'
        ? squareThumbnail(decoded, LONGEST_SIDE)
        : fitThumbnail(decoded, PHOTO_LONGEST_SIDE);
  } catch {
    throw unreadable();
  }
  const picture =
    mode === 'square' ? upright(raster, orientation) : uprightAny(raster, orientation);
  return { bytes: await codecs.encode(picture), width: picture.width, height: picture.height };
}

type Log = { error(message: string): void; warn(message: string): void };

/**
 * An event or post photo: a copy without EXIF or GPS data, the whole picture at most 1600 pixels on the
 * longest side. Read, written next to the original and removed with the caller's own rights, so Storage's
 * policies (event.update, post edit) decide who may do it; the service key touches nothing.
 */
async function cleanPhoto(
  deps: AvatarDeps,
  req: Request,
  bucketName: 'event-images' | 'post-photos',
  path: string,
  log: Log,
): Promise<AvatarResizeResponse> {
  const wellFormed = bucketName === 'event-images' ? isEventImagePath(path) : isPostPhotoPath(path);
  if (!wellFormed) throw new EdgeError('edgeErrors.errors.forbidden', 403);
  const bucket = deps.user(req).storage.from(bucketName);
  const original = await bucket.download(path);
  if (original.error || !original.data) throw new EdgeError('edgeErrors.errors.fileMissing', 404);
  if (original.data.size > PHOTO_BUCKET_LIMITS[bucketName]) {
    throw new EdgeError('edgeErrors.errors.imageTooLarge', 413);
  }
  const copy = await resize(new Uint8Array(await original.data.arrayBuffer()), deps.codecs, 'fit');
  const folder = path.slice(0, path.lastIndexOf('/') + 1);
  const next = `${folder}${crypto.randomUUID()}.webp`;
  const stored = await bucket.upload(next, copy.bytes, { contentType: 'image/webp' });
  if (stored.error) {
    log.error('copy_not_stored');
    throw new EdgeError('edgeErrors.errors.serverError', 500);
  }
  const removed = await bucket.remove([path]);
  if (removed.error) log.warn('original_not_removed');
  return { path: next, width: copy.width, height: copy.height, bytes: copy.bytes.byteLength };
}

export function avatarResizeHandler(env: Env, deps: AvatarDeps) {
  const now = deps.now ?? Date.now;
  return handle(
    {
      name: 'avatar-resize',
      methods: ['POST'],
      origins: allowedOrigins(env),
      schema: avatarResizeRequestSchema,
      ...(deps.write && { write: deps.write }),
    },
    async ({ req, body, log }): Promise<AvatarResizeResponse> => {
      const { userId } = await requireUser(req, deps.verify);
      let config: Config;
      let service: RpcClient & StorageClient;
      try {
        config = loadConfig(env);
        service = deps.service();
      } catch {
        log.error('configuration_invalid');
        throw new EdgeError('edgeErrors.errors.notConfigured', 503);
      }
      if (!config.CODE_HMAC_PEPPER) throw new EdgeError('edgeErrors.errors.notConfigured', 503);
      const photoBucket = body.bucket;
      await takeCounter(
        service,
        config.CODE_HMAC_PEPPER,
        photoBucket
          ? { kind: 'photo', subject: userId, max: PHOTOS_PER_HOUR, unit: 'hour' }
          : { kind: 'avatar', subject: userId, max: UPLOADS_PER_HOUR, unit: 'hour' },
        now,
      );
      if (photoBucket) return await cleanPhoto(deps, req, photoBucket, body.path, log);
      if (!isOwnAvatarPath(userId, body.path)) {
        throw new EdgeError('edgeErrors.errors.forbidden', 403);
      }

      const original = await deps.user(req).storage.from(BUCKET).download(body.path);
      if (original.error || !original.data) {
        throw new EdgeError('edgeErrors.errors.fileMissing', 404);
      }
      if (original.data.size > MAX_BYTES) {
        throw new EdgeError('edgeErrors.errors.imageTooLarge', 413);
      }
      const copy = await resize(new Uint8Array(await original.data.arrayBuffer()), deps.codecs);

      const bucket = service.storage.from(BUCKET);
      const path = `${userId}/avatar/${crypto.randomUUID()}.webp`;
      const stored = await bucket.upload(path, copy.bytes, { contentType: 'image/webp' });
      if (stored.error) {
        log.error('copy_not_stored');
        throw new EdgeError('edgeErrors.errors.serverError', 500);
      }
      // Only now: a failure above leaves the original. One left behind goes with the orphan sweep.
      const removed = await bucket.remove([body.path]);
      if (removed.error) log.warn('original_not_removed');
      return { path, width: copy.width, height: copy.height, bytes: copy.bytes.byteLength };
    },
  );
}
