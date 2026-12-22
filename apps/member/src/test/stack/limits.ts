/// <reference types="node" />
/**
 * Forgets the hits of the rate limits and daily budgets of a local full stack. One machine reaches
 * them (per address: 6 signups an hour, 5 SMS a day) long before a suite ends. They have no API
 * grants, so this goes to the database of the slot's container.
 */
import { execFileSync } from 'node:child_process';

import { slotFrom } from './env';

export function resetFunctionLimits(): void {
  execFileSync(
    'docker',
    [
      'exec',
      `supabase_db_dm-slot${slotFrom()}`,
      'psql',
      '-U',
      'postgres',
      '-qc',
      'delete from public.service_counters; delete from public.rate_limits',
    ],
    { stdio: 'ignore' },
  );
}
