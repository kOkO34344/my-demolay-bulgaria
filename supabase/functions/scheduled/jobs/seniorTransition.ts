/**
 * Moves everyone who turned 21 to the senior class (M2d): active members with an account and
 * pre-loaded people with none. Only the class changes; a role, the chapter and the consents stay,
 * so an officer keeps his office until the end of his term. The rule lives in SQL
 * (`service_senior_transition_run`, on the Europe/Sofia calendar date) and is safe to run twice:
 * the second run finds nobody. The congratulation email is queued by SQL for `send-outbox`.
 * The summary holds two counts and nothing else.
 */
import { seniorRunSchema } from '../../../contracts/people.ts';
import { callRpc } from '../../_shared/core/signupCounters.ts';
import type { Job } from './types.ts';

export const seniorTransition: Job = async ({ database, log }) => {
  try {
    const run = seniorRunSchema.parse(await callRpc(database, 'service_senior_transition_run', {}));
    return {
      ok: true,
      summary: { promotedMembers: run.promotedMembers, promotedPeople: run.promotedPeople },
    };
  } catch (error) {
    // No message: a database error may quote a value.
    log.error('senior_transition_failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return { ok: false, summary: { failed: 1 } };
  }
};
