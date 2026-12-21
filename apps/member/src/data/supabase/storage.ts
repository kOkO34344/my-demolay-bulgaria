import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@db/generated/database.types';

import { fileTooLargeError, toSupabaseError } from './errors';
import { subscribeSessionEvents } from './session';
import { ValidationError } from '@/data/errors';

const MIB = 1024 * 1024;

export const BUCKETS = ['avatars', 'post-photos', 'event-images', 'resources'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** The size limit of each bucket, as configured in SQL (`file_size_limit`). */
export const BUCKET_LIMITS: Readonly<Record<Bucket, number>> = {
  avatars: 2 * MIB,
  'post-photos': 3 * MIB,
  'event-images': 2 * MIB,
  resources: 500 * MIB,
};

/** The MIME types each bucket accepts (`allowed_mime_types` in SQL). */
export const BUCKET_MIME_TYPES: Readonly<Record<Bucket, readonly string[]>> = {
  avatars: ['image/jpeg', 'image/png', 'image/webp'],
  'post-photos': ['image/jpeg', 'image/png', 'image/webp'],
  'event-images': ['image/jpeg', 'image/png', 'image/webp'],
  resources: [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'image/png',
    'image/jpeg',
    'image/svg+xml',
    'application/zip',
    'application/x-zip-compressed',
    'video/mp4',
    'text/plain',
  ],
};

/**
 * The project-wide Storage limit (`storage.file_size_limit` in supabase/config.jsonc, also the Free
 * plan's cap). The one constant to change with the owner's plan decision (question Q15); never
 * raise the limit in the config alone. Keep `DEFAULT_MAX_UPLOAD_MB` in errors.ts equal to it.
 */
export const PROJECT_UPLOAD_LIMIT = 50 * MIB;

/** What an upload may be at most: the bucket limit, capped by the project limit. */
export function effectiveUploadLimit(bucket: Bucket): number {
  return Math.min(BUCKET_LIMITS[bucket], PROJECT_UPLOAD_LIMIT);
}

/** A signed URL is a bearer credential (minors' avatars and photos): short expiry, short cache. */
export const SIGNED_URL_EXPIRY_SECONDS = 600;
export const SIGNED_URL_CACHE_MS = 8 * 60 * 1000;

export type UploadSource = Blob | File | string;

/** `data:<mime>;base64,<data>` to a Blob. Throws a `ValidationError` for anything else. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) throw new ValidationError({ file: 'validation.invalid' });
  const mime = match[1] ?? 'application/octet-stream';
  const body = match[3] ?? '';
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    if (match[2]) {
      const binary = atob(body);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(body));
    }
  } catch {
    throw new ValidationError({ file: 'validation.invalid' });
  }
  return new Blob([bytes], { type: mime });
}

function toBlob(source: UploadSource): Blob {
  return typeof source === 'string' ? dataUrlToBlob(source) : source;
}

export interface UploadOptions {
  /** Override the declared type (default: the blob's own). */
  contentType?: string;
  /** Tests override the project limit. */
  projectLimit?: number;
}

/**
 * Uploads one object to a private bucket (`upsert: false`: a path is written once). The size and
 * the type are checked against the bucket first, so the member sees a message instead of a raw
 * Storage error; a Storage 413 (a project cap that is lower still) maps to the same message.
 * Returns the path.
 */
export async function uploadObject(
  client: SupabaseClient<Database>,
  bucket: Bucket,
  path: string,
  source: UploadSource,
  options: UploadOptions = {},
): Promise<string> {
  const blob = toBlob(source);
  const limit = Math.min(BUCKET_LIMITS[bucket], options.projectLimit ?? PROJECT_UPLOAD_LIMIT);
  if (blob.size > limit) throw fileTooLargeError(Math.floor(limit / MIB));
  const contentType = options.contentType ?? blob.type;
  const allowed = BUCKET_MIME_TYPES[bucket];
  if (!allowed.includes(contentType)) {
    throw new ValidationError({ file: 'validation.invalid' });
  }
  const { error } = await client.storage
    .from(bucket)
    .upload(path, blob, { upsert: false, ...(contentType ? { contentType } : {}) });
  if (error) {
    throw toSupabaseError(
      error,
      { type: 'file', id: path },
      { maxUploadMb: Math.floor(limit / MIB) },
    );
  }
  return path;
}

/** Removes objects (best effort for cleanup after a failed write; the caller decides what to do). */
export async function removeObjects(
  client: SupabaseClient<Database>,
  bucket: Bucket,
  paths: string[],
): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await client.storage.from(bucket).remove(paths);
  if (error) throw toSupabaseError(error);
}

// ---- signed URLs -----------------------------------------------------------------------------

export interface UrlSigner {
  /** One `createSignedUrls` call per bucket; a path the caller may not sign maps to `null`. */
  signMany(bucket: Bucket, paths: readonly string[]): Promise<Map<string, string | null>>;
  /** Replaces the avatar path of every `{ id, displayName, avatarUrl }` in a DTO with a URL or null. */
  signPersonRefs<T>(value: T): Promise<T>;
  /** Forgets every cached URL (sign-out, session events, a user change). */
  clear(): void;
  /** Stops listening to session events. */
  dispose(): void;
}

export interface SignerOptions {
  /** The clock, for tests. */
  now?: () => number;
}

interface CacheEntry {
  url: string;
  at: number;
}

const isPath = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && !/^(https?:|data:|blob:)/i.test(value);

/**
 * Mints signed URLs with the caller's own session and keeps them in memory only (never persisted).
 * The cache key is `userId/bucket/path` and a URL is reused for at most 8 minutes (below its
 * 10 minute expiry, so a cached URL is never served expired). The cache is cleared on sign-out,
 * on `account_inactive`, on a refresh for a different user and whenever the signer sees a user id
 * different from the one it cached for, so a second user on a shared device never receives a URL
 * minted for the first.
 */
export function createUrlSigner(
  client: SupabaseClient<Database>,
  { now = Date.now }: SignerOptions = {},
): UrlSigner {
  const cache = new Map<string, CacheEntry>();
  let cachedFor: string | null = null;

  const clear = () => {
    cache.clear();
    cachedFor = null;
  };

  const unsubscribe = subscribeSessionEvents((event) => {
    if (event.type === 'signed_out' || event.type === 'account_inactive') clear();
    else if (event.userId !== cachedFor) clear();
  });

  async function currentUserId(): Promise<string | null> {
    const { data } = await client.auth.getSession();
    return data.session?.user.id ?? null;
  }

  async function signMany(
    bucket: Bucket,
    paths: readonly string[],
  ): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    const unique = [...new Set(paths)];
    if (unique.length === 0) return result;
    const userId = await currentUserId();
    if (userId === null) {
      clear();
      for (const path of unique) result.set(path, null);
      return result;
    }
    if (cachedFor !== userId) {
      cache.clear();
      cachedFor = userId;
    }

    const missing: string[] = [];
    for (const path of unique) {
      const hit = cache.get(`${userId}/${bucket}/${path}`);
      if (hit && now() - hit.at < SIGNED_URL_CACHE_MS) result.set(path, hit.url);
      else missing.push(path);
    }
    if (missing.length === 0) return result;

    const signed = await createSignedUrls(client, bucket, missing);
    // The session may have changed while the request was in flight: do not cache for the old user.
    const stillSame = (await currentUserId()) === userId;
    const byPath = new Map(signed.map((item) => [item.path, item]));
    for (const path of missing) {
      const item = byPath.get(path);
      const url = item && !item.error && item.signedUrl ? item.signedUrl : null;
      if (url && stillSame) cache.set(`${userId}/${bucket}/${path}`, { url, at: now() });
      result.set(path, stillSame ? url : null);
    }
    return result;
  }

  async function signPersonRefs<T>(value: T): Promise<T> {
    const paths = new Set<string>();
    const collect = (node: unknown): void => {
      if (Array.isArray(node)) node.forEach(collect);
      else if (node && typeof node === 'object') {
        if (isPersonRef(node) && isPath(node.avatarUrl)) paths.add(node.avatarUrl);
        Object.values(node).forEach(collect);
      }
    };
    collect(value);
    if (paths.size === 0) return value;
    const signed = await signMany('avatars', [...paths]);
    const rewrite = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(rewrite);
      if (node && typeof node === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(node)) out[key] = rewrite(child);
        if (isPersonRef(node) && isPath(node.avatarUrl))
          out.avatarUrl = signed.get(node.avatarUrl) ?? null;
        return out;
      }
      return node;
    };
    return rewrite(value) as T;
  }

  return {
    signMany,
    signPersonRefs,
    clear,
    dispose: () => {
      unsubscribe();
      clear();
    },
  };
}

async function createSignedUrls(
  client: SupabaseClient<Database>,
  bucket: Bucket,
  paths: string[],
): Promise<Array<{ path: string | null; signedUrl: string | null; error: string | null }>> {
  try {
    const response = await client.storage
      .from(bucket)
      .createSignedUrls(paths, SIGNED_URL_EXPIRY_SECONDS);
    return response.data ?? [];
  } catch {
    return [];
  }
}

function isPersonRef(node: object): node is { avatarUrl: unknown } {
  const record = node as Record<string, unknown>;
  return (
    'avatarUrl' in record &&
    'displayName' in record &&
    ('id' in record || 'userId' in record) &&
    typeof record.displayName === 'object'
  );
}
