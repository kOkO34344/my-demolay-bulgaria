/**
 * `POST avatar-resize` (signed-in member). Turns a picture the caller uploaded under their own folder
 * into a square copy of at most 512 pixels with no EXIF or GPS data, then removes the original
 * (decision 14). The app stores the returned path with `update_own_profile`.
 */
import { avatarResizeRequestSchema, type AvatarResizeResponse } from '../../contracts/functions.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError } from '../_shared/core/errors.ts';
import { isOwnAvatarPath } from '../_shared/core/paths.ts';
import { takeCounter, type RpcClient } from '../_shared/core/signupCounters.ts';
import { requireUser, type ClaimsVerifier } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';
import type { Codecs } from './codecs.ts';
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

async function resize(bytes: Uint8Array, codecs: Codecs) {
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
  let square: Raster;
  try {
    square = squareThumbnail(await codecs.decode(format, bytes), LONGEST_SIDE);
  } catch {
    throw unreadable();
  }
  const picture = upright(square, orientation);
  return { bytes: await codecs.encode(picture), width: picture.width, height: picture.height };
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
      await takeCounter(
        service,
        config.CODE_HMAC_PEPPER,
        { kind: 'avatar', subject: userId, max: UPLOADS_PER_HOUR, unit: 'hour' },
        now,
      );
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
