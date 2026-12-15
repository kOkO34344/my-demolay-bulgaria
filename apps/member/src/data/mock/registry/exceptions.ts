import { db } from '@/data/store';
import type { ID, LocalizedText, SyncException, SyncExceptionKind } from '@/domain';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';

/**
 * Exceptions raised by the registry import. The texts name the registry reference and codes only:
 * never a person's name or birth date (the staged rows do not hold them).
 */

export function exceptionDetails(
  kind: SyncExceptionKind,
  ref: string,
  code: string | null,
): LocalizedText {
  const c = code ?? '';
  switch (kind) {
    case 'unmapped_position':
      return {
        en: `Record ${ref} has the position code ${c}, which has no mapping rule. The member keeps basic member access until a rule exists.`,
        bg: `Записът ${ref} е с код на длъжност ${c}, за който няма правило за съответствие. Членът запазва основен достъп на член, докато не бъде създадено правило.`,
      };
    case 'duplicate_member':
      return {
        en: `Record ${ref} repeats a DeM ID that appears earlier in the file. The record was skipped. Check whether they are the same person and upload a corrected file.`,
        bg: `Записът ${ref} повтаря DeM ID, което се среща по-рано във файла. Записът е пропуснат. Проверете дали става дума за един и същ човек и качете коригиран файл.`,
      };
    case 'unknown_chapter':
      return {
        en: `Record ${ref} refers to chapter code ${c}, which is not configured in the portal. The record was skipped.`,
        bg: `Записът ${ref} се отнася за обител с код ${c}, която не е настроена в портала. Записът е пропуснат.`,
      };
    case 'conflict':
      return {
        en: `The chapter code ${c} in record ${ref} differs from the chapter the portal has for this member. Choose which value to keep.`,
        bg: `Кодът на обител ${c} в записа ${ref} се различава от обителта на члена в портала. Изберете коя стойност да остане.`,
      };
    case 'left_registry':
      return {
        en: `Record ${ref} says the member left the registry. No account was suspended; decide what to do.`,
        bg: `Записът ${ref} сочи, че членът е напуснал регистъра. Никой акаунт не е спрян; решете какво да се направи.`,
      };
    case 'missing_consent':
      return {
        en: `Record ${ref} is for a member under 18 without a parental consent date. The record was skipped until a corrected file is uploaded.`,
        bg: `Записът ${ref} е за член под 18 години без дата на родителско съгласие. Записът е пропуснат, докато не бъде качен коригиран файл.`,
      };
    case 'identity_mismatch':
      return {
        en: `Registry record ${ref} does not match the member record for its DeM ID (date of birth or surname differ). No role was changed.`,
        bg: `Записът ${ref} от регистъра не съвпада с данните на члена за неговия DeM ID (датата на раждане или фамилията се различават). Не е променена роля.`,
      };
  }
}

/** Creates an open exception unless one with the same kind and reference is already open. */
export function raiseException(input: {
  kind: SyncExceptionKind;
  externalRef: string;
  jobId: ID | null;
  code?: string | null;
}): SyncException | null {
  const exists =
    db.count(
      'registryExceptions',
      (e) => e.status === 'open' && e.kind === input.kind && e.externalRef === input.externalRef,
    ) > 0;
  if (exists) return null;
  const exception: SyncException = {
    id: createId('exc'),
    jobId: input.jobId,
    kind: input.kind,
    externalRef: input.externalRef,
    details: exceptionDetails(input.kind, input.externalRef, input.code ?? null),
    status: 'open',
    resolution: null,
    createdAt: clock.nowIso(),
  };
  db.upsert('registryExceptions', exception);
  return exception;
}
