/// <reference types="node" />
/**
 * Forgets the hits of the rate limits and daily budgets of a local full stack. One machine reaches
 * them (per address: 6 signups an hour, 5 SMS a day) long before a suite ends. They have no API
 * grants, so this goes to the database of the slot's container.
 */
import { execFileSync } from 'node:child_process';

import { slotFrom } from './env';

function sql(statement: string): void {
  execFileSync(
    'docker',
    ['exec', `supabase_db_dm-slot${slotFrom()}`, 'psql', '-U', 'postgres', '-qc', statement],
    { stdio: 'ignore' },
  );
}

export function resetFunctionLimits(): void {
  sql('delete from public.service_counters; delete from public.rate_limits');
}

/**
 * Drops notification mail that has waited for over a minute. The specs before queue hundreds of
 * rows and no worker runs on a local stack, so a spec that sends would first work through them all.
 */
export function discardStaleMail(): void {
  sql(
    "delete from public.email_outbox where state = 'pending' and created_at < now() - interval '1 minute'",
  );
}
