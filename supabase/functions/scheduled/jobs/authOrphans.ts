/**
 * Deletes the GoTrue users the signup function created that never got a member row. SQL lists them
 * (by the `created_by` mark and age); nothing else is deleted.
 */
import { serviceOrphanAuthUserIdSchema } from '../../../contracts/services.ts';
import { callRpc } from '../../_shared/core/signupCounters.ts';
import type { Job } from './types.ts';

export const ORPHAN_USER_LIMIT = 100;

export const authOrphans: Job = async ({ database, log }) => {
  const ids = serviceOrphanAuthUserIdSchema.array().parse(
    await callRpc(database, 'service_orphan_auth_user_ids', {
      p_older_than: '1 hour',
      p_limit: ORPHAN_USER_LIMIT,
    }),
  );
  let deleted = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      const { error } = await database.auth.admin.deleteUser(id);
      // 404: another run was faster.
      if (error && error.status !== 404) failed += 1;
      else deleted += 1;
    } catch {
      failed += 1;
    }
  }
  if (failed > 0) log.error('delete_user_failed', { failed });
  return { ok: failed === 0, summary: { found: ids.length, deleted, failed } };
};
