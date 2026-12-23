/**
 * Deletes what has expired: signup drafts and old rate limits, staged registry rows, and the
 * service tables. The three parts are independent, so one that fails does not stop the others.
 */
import {
  purgeServiceDataSchema,
  servicePurgeRegistryRowsSchema,
} from '../../../contracts/services.ts';
import { callRpc } from '../../_shared/core/signupCounters.ts';
import type { Job } from './types.ts';

export const purge: Job = async ({ database, log }) => {
  const summary: Record<string, unknown> = {};
  let failed = 0;
  const step = async (name: string, rpc: string, read: (data: unknown) => unknown) => {
    try {
      summary[name] = read(await callRpc(database, rpc, {}));
    } catch (error) {
      failed += 1;
      log.error('purge_failed', { rpc, error: error instanceof Error ? error.name : 'unknown' });
    }
  };
  // `purge_expired_accounts_data` answers `{ drafts, rateLimits }`.
  await step('accounts', 'purge_expired_accounts_data', (data) => data);
  await step('registryRows', 'service_purge_registry_rows', (data) =>
    servicePurgeRegistryRowsSchema.parse(data),
  );
  await step('services', 'purge_service_data', (data) => purgeServiceDataSchema.parse(data));
  if (failed > 0) summary.failed = failed;
  return { ok: failed === 0, summary };
};
