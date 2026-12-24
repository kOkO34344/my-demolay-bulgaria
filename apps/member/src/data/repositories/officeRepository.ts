import type { ID } from '@/domain';
import type {
  ChapterOfficers,
  CorrectTermInput,
  EndOfficeInput,
  OfficeCheck,
  OfficeTermQuery,
  OfficeTermView,
  RecordOfficeInput,
  RecordOfficeResult,
} from '@/domain/types/offices';

/**
 * Chapter offices and their terms (M2e.2). The mock is the contract; the SQL names are in brackets
 * (band 94, `supabase/contracts/governance.ts`). Error keys are `governanceDb.errors.*`; a refused
 * record or end is a ForbiddenError whose reason is one of `OFFICE_REFUSALS`.
 */
export interface OfficeRepository {
  /** [`chapter_officers`] `chapter.read` at the chapter: titles and holders, no contact data. */
  listOfficers(chapterId: ID): Promise<ChapterOfficers>;
  /** [`list_office_terms`] Open terms to `chapter.read`; ended terms only to recorders and admins. */
  listTerms(query: OfficeTermQuery): Promise<OfficeTermView[]>;
  /** No RPC: the client copy of the recorder rule, for display only (the server re-checks). */
  checkRecord(input: RecordOfficeInput): Promise<OfficeCheck>;
  /** [`record_office`] `office.record` and the per-office rule; audited `office.recorded`. */
  recordOffice(input: RecordOfficeInput): Promise<RecordOfficeResult>;
  /** [`end_office`] Closes the term and its projected role; audited `office.ended`. */
  endOffice(termId: ID, input: EndOfficeInput): Promise<OfficeTermView>;
  /** [`correct_office_term`] Sysadmin only; audited `office.corrected`. */
  correctTerm(termId: ID, input: CorrectTermInput): Promise<OfficeTermView>;
}
