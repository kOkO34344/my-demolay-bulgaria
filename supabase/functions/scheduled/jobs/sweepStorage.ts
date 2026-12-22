/**
 * Removes stored objects nothing refers to. SQL decides which (and how old they must be); this job
 * only deletes the names it was given, through the Storage API. Each run takes a limited number, so
 * several runs drain a backlog.
 */
import {
  resourceUploadExpiredSchema,
  storageObjectNameSchema,
} from '../../../contracts/services.ts';
import { callRpc } from '../../_shared/core/signupCounters.ts';
import type { Database, Job } from './types.ts';

export const ORPHAN_BUCKETS = {
  'post-photos': 'postPhotos',
  avatars: 'avatars',
  'event-images': 'eventImages',
} as const;
export const ORPHAN_LIMIT = 200;
export const UPLOAD_LIMIT = 100;
export const REMOVE_BATCH = 100;

/** A name that is already gone is not an error for Storage, so a repeated run is safe. */
async function remove(database: Database, bucket: string, names: string[]): Promise<void> {
  for (let start = 0; start < names.length; start += REMOVE_BATCH) {
    const { error } = await database.storage
      .from(bucket)
      .remove(names.slice(start, start + REMOVE_BATCH));
    if (error) throw new Error('storage_remove_failed');
  }
}

export const sweepStorage: Job = async ({ database, log }) => {
  const summary: Record<string, unknown> = {};
  let failed = 0;
  const step = async (name: string, run: () => Promise<number>) => {
    try {
      summary[name] = await run();
    } catch (error) {
      failed += 1;
      log.error('sweep_failed', {
        step: name,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  };
  const names = (data: unknown) => storageObjectNameSchema.array().parse(data);

  for (const [bucket, name] of Object.entries(ORPHAN_BUCKETS)) {
    await step(name, async () => {
      const orphans = names(
        await callRpc(database, 'storage_orphans', {
          p_bucket: bucket,
          p_min_age: '24 hours',
          p_limit: ORPHAN_LIMIT,
        }),
      );
      await remove(database, bucket, orphans);
      return orphans.length;
    });
  }

  await step('reservations', async () => {
    const expired = resourceUploadExpiredSchema
      .array()
      .parse(await callRpc(database, 'resource_uploads_expired', { p_limit: UPLOAD_LIMIT }));
    if (expired.length === 0) return 0;
    // Forgotten only after the objects are gone: a failure keeps the rows for the next run.
    await remove(
      database,
      'resources',
      expired.map((row) => row.storage_path),
    );
    return (await callRpc(database, 'resource_uploads_forget', {
      p_ids: expired.map((row) => row.id),
    })) as number;
  });

  await step('watermarks', async () => {
    const leftovers = names(
      await callRpc(database, 'watermark_leftovers', {
        p_min_age: '1 hour',
        p_limit: ORPHAN_LIMIT,
      }),
    );
    await remove(database, 'resources', leftovers);
    return leftovers.length;
  });

  if (failed > 0) summary.failed = failed;
  return { ok: failed === 0, summary };
};
