import type { ID, ISODate } from '@/domain';
import type {
  ChapterOption,
  ClaimConfirmInput,
  ClaimStep,
  EnrichmentAnswers,
  EnrichmentInput,
  MyPersonRecord,
} from '@/domain/types/people';

/**
 * The signed-in member's own person record: the first sign-in wizard (M2d.5). Own record only;
 * never restricted data. Contract of `claim_mine`, `claim_confirm`, `claim_set_step`,
 * `enrichment_mine`, `enrichment_submit` and `enrichment_skip`.
 */
export interface ClaimRepository {
  /** Null for a member with no person record (self-signup, a parent). */
  mine(): Promise<MyPersonRecord | null>;
  /**
   * Records the confirmation and the fields the person fills in. A correction of a name, chapter or
   * DeM ID is stored as a note and never applied. A birth date already on file cannot be changed
   * (`peopleDb.errors.birthDateOnFile`); a newly supplied one that makes the member a minor sends
   * the claim back to the minor path (parent email required, status `pending`).
   */
  confirm(input: ClaimConfirmInput): Promise<MyPersonRecord>;
  setStep(step: ClaimStep): Promise<void>;
  enrichment(): Promise<EnrichmentAnswers | null>;
  /** Each answer is optional (50 to 500 characters); at least one is needed. No audit row. */
  submitEnrichment(input: EnrichmentInput): Promise<EnrichmentAnswers>;
  skipEnrichment(): Promise<void>;
  /**
   * The active chapters a person with no chapter may pick: empty unless `confirmFields` holds
   * `chapter`. Contract of `claim_chapter_options`.
   */
  chapterOptions(): Promise<ChapterOption[]>;
  /**
   * Sets the chapter of the signed-in person whose record has none, on the record and the account,
   * and clears the question. Own record only, audited, idempotent by request id. Until it is
   * called the account sits in the hidden national holding chapter and sees nothing of any chapter.
   * Contract of `claim_chapter_pick`.
   */
  pickChapter(chapterId: ID): Promise<MyPersonRecord>;
  /**
   * Confirms or corrects the birth date of a person whose record differs between eScribe and the
   * ledger, and clears the question. A date that would make an adult a minor is refused
   * (`peopleDb.errors.birthDateNeedsAdmin`). Own record only, audited, idempotent by request id.
   * Contract of `claim_birth_date_confirm`.
   */
  confirmBirthDate(birthDate: ISODate): Promise<MyPersonRecord>;
}
