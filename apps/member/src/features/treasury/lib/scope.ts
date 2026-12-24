import { useCan } from '@/auth';

const NATIONAL = { chapterId: null, level: 'national' } as const;

/** What the signed-in reader may do on the treasury pages (display only; the repository re-checks every call). */
export function useTreasuryAbilities() {
  const readsAll = useCan('payment.read.all', NATIONAL);
  const recordsAny = useCan('payment.record');
  const recordsNational = useCan('payment.record', NATIONAL);
  const manages = useCan('system.manage', NATIONAL);
  return { readsAll, recordsAny, recordsNational, manages };
}
