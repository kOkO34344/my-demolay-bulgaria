import type { DuesState } from '@/data/store';
import { createId } from '@/lib/ids';

import {
  loadState,
  pendingConfirmationNotice,
  runDaily,
  storeState,
  today,
  type RunResult,
} from './dues';

/**
 * The mock's stand-in for the scheduled `service_dues_run_daily` job: it runs once per Sofia day, the first time any dues
 * call happens that day (a real deployment runs it from cron). Tests move the day with `setClock`, so "time advances" means
 * the next call does what the job would have done. Returns the state after the run.
 */
export function runDailyAndStore(): DuesState {
  const state = loadState();
  const asOf = today();
  if (state.runs.includes(asOf)) return state;
  runDaily(state, asOf, true, createId);
  pendingConfirmationNotice(state, asOf);
  storeState(state);
  return state;
}

/** Runs the job for an explicit date (the golden test and the seed): charges only unless `remind`. */
export function runDailyFor(state: DuesState, asOf: string, remind: boolean): RunResult {
  const result = runDaily(state, asOf, remind, createId);
  if (remind) pendingConfirmationNotice(state, asOf);
  return result;
}
