/**
 * The daily dues run (M2f.5, rule R2 to R8 of M2f): `service_dues_run_daily` generates the charges
 * due within the ahead window, voids what the rules now forbid, sends the reminders (none before
 * `reminders_from`) and, on the 1st, the sysadmins' notice while Q18 or Q21 is unconfirmed. The SQL
 * takes the date from the database clock and is safe to run twice: the second run of a day creates
 * and sends nothing. The summary holds counts only.
 */
import { z } from 'zod';

import { callRpc } from '../../_shared/core/signupCounters.ts';
import type { Job } from './types.ts';

const count = z.number().int().nonnegative();
/** Strict: an unexpected key fails the job instead of reaching `job_runs`. */
export const duesRunSchema = z.strictObject({
  runDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  created: count,
  voided: count,
  reminders: count,
  skippedNoAccount: count,
  skippedNoDemId: count,
});

export const duesDaily: Job = async ({ database, log }) => {
  try {
    const run = duesRunSchema.parse(await callRpc(database, 'service_dues_run_daily', {}));
    return {
      ok: true,
      summary: {
        runDate: run.runDate,
        created: run.created,
        voided: run.voided,
        reminders: run.reminders,
        skippedNoAccount: run.skippedNoAccount,
        skippedNoDemId: run.skippedNoDemId,
      },
    };
  } catch (error) {
    // No message: a database error may quote a value.
    log.error('dues_daily_failed', { error: error instanceof Error ? error.name : 'unknown' });
    return { ok: false, summary: { failed: 1 } };
  }
};
