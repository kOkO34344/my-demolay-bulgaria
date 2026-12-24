import { NotImplementedError } from '@/data/errors';
import type { OfficeRepository } from '@/data/repositories';

/** Mock `OfficeRepository`, registered by M2e.0; M2e.2 writes the rules. */
export function createMockOfficeRepository(): OfficeRepository {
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
