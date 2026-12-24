import type { SupabaseDeps } from '../rpc';
import { NotImplementedError } from '@/data/errors';
import type { OfficeRepository } from '@/data/repositories';

/**
 * Supabase stub of `OfficeRepository` (M2e.0). The adapter over `chapter_officers`,
 * `list_office_terms`, `record_office`, `end_office` and `correct_office_term` (band 94) comes with
 * the M4 hand-off; every method throws until then.
 */
export function createSupabaseOfficeRepository(_deps: SupabaseDeps): OfficeRepository {
  const stub = (operation: string) => () => Promise.reject(new NotImplementedError(operation));
  return {
    listOfficers: stub('offices.listOfficers'),
    listTerms: stub('offices.listTerms'),
    checkRecord: stub('offices.checkRecord'),
    recordOffice: stub('offices.recordOffice'),
    endOffice: stub('offices.endOffice'),
    correctTerm: stub('offices.correctTerm'),
  };
}
