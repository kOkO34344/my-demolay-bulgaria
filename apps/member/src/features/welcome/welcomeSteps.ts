import type { ClaimField, ClaimStep, ConfirmField } from '@/domain/types/people';

/** What decides the steps of one member's wizard. */
export interface WelcomeContext {
  /** The member has a person record (a pre-loaded person). Self-signup and parents do not. */
  hasPerson: boolean;
  /** A parent account: no enrichment questions. */
  isParent: boolean;
  /** What the record still lacks (`missingClaimFields`). */
  missingFields: readonly ClaimField[];
  /**
   * Questions the import left open: `birthDate` (eScribe and the ledger differ) adds a confirm step
   * inside the stored `confirm` step; `chapter` (none on file) adds the chapter step after the
   * enrichment questions.
   */
  confirmFields?: readonly ConfirmField[];
  /** Ids of the extra steps that apply to this member, with the step each follows. */
  extras?: ReadonlyArray<{ id: ExtraStepId; after: 'enrichment' }>;
}

export type ExtraStepId = 'chapter';
/** `missing` is shown inside the stored `confirm` step. */
export type WelcomeStepId =
  'confirm' | 'missing' | 'birthcheck' | 'photo' | 'enrichment' | ExtraStepId | 'questionnaire';

/** Steps shown inside the stored `confirm` step: they follow it in the URL (`?step=`). */
export const CONFIRM_SUBSTEPS: readonly WelcomeStepId[] = ['missing', 'birthcheck'];

/** Steps that may be put off with "later". */
export const LATER_STEPS: readonly WelcomeStepId[] = ['photo', 'enrichment'];

/** The steps one member goes through, in order. */
export function welcomeStepsFor(context: WelcomeContext): WelcomeStepId[] {
  const steps: WelcomeStepId[] = [];
  if (context.hasPerson) {
    steps.push('confirm');
    if (context.missingFields.length > 0) steps.push('missing');
    // A date that is missing is asked for in `missing`; only a date that differs is confirmed here.
    if (
      context.confirmFields?.includes('birthDate') &&
      !context.missingFields.includes('birthDate')
    ) {
      steps.push('birthcheck');
    }
  }
  steps.push('photo');
  if (!context.isParent) steps.push('enrichment');
  // Not skippable: until a chapter is picked the account sits in the national holding chapter.
  if (
    context.hasPerson &&
    context.confirmFields?.includes('chapter') &&
    !steps.includes('chapter')
  ) {
    steps.push('chapter');
  }
  for (const extra of context.extras ?? []) {
    const at = steps.indexOf(extra.after);
    // An extra step follows its anchor; where the anchor is absent (parents) it does not apply.
    if (at >= 0 && !steps.includes(extra.id)) steps.splice(at + 1, 0, extra.id);
  }
  steps.push('questionnaire');
  return steps;
}

/** The step id stored by `claims.setStep` for a wizard step. */
export function storedStepOf(step: WelcomeStepId): ClaimStep {
  return CONFIRM_SUBSTEPS.includes(step) ? 'confirm' : (step as ClaimStep);
}

const CANON: readonly ClaimStep[] = [
  'confirm',
  'photo',
  'enrichment',
  'chapter',
  'questionnaire',
  'done',
];

/**
 * Where a member resumes: the step stored for them, or the next step of theirs after it when that

 */
export function resumeStep(stored: ClaimStep, steps: readonly WelcomeStepId[]): WelcomeStepId {
  const from = CANON.indexOf(stored);
  for (const step of steps) {
    if (CANON.indexOf(storedStepOf(step)) >= from) return step;
  }
  return 'questionnaire';
}

/** The step after `current`, or `questionnaire` when there is none. */
export function nextStep(steps: readonly WelcomeStepId[], current: WelcomeStepId): WelcomeStepId {
  const at = steps.indexOf(current);
  return steps[at + 1] ?? 'questionnaire';
}
