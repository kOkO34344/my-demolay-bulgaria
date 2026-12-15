import type { FieldValues, Resolver } from 'react-hook-form';
import type { z } from 'zod';

import { errorMessageKey, isConflict, isValidationError } from '@/data/errors';
import type { Permission, Role, Scope, ScopeLevel } from '@/domain';
import { isoToSofiaWallTime, sofiaWallTimeToIso } from '@/i18n/public';

import { clampDuration } from './rolesView';

/** Reason limits shown next to the counters (the schemas use the same numbers). */
export const REASON_MAX = 500;

/** The scope part every dialog form shares. A level, one chapter or a list of chapters. */
export interface ScopeFormValues {
  scopeLevel: ScopeLevel | '';
  chapter: string;
  chapters: string[];
}

export interface AssignFormValues extends ScopeFormValues {
  userId: string;
  role: Role | '';
  reason: string;
}

export interface SpecialFormValues extends ScopeFormValues {
  userId: string;
  permission: Permission | '';
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  approverId: string;
  reason: string;
}

/** The scope the form describes; null while the level or its chapters are not chosen yet. */
export function scopeFromForm(values: ScopeFormValues): Scope | null {
  const level = values.scopeLevel;
  if (level === '') return null;
  if (level === 'chapter') return values.chapter ? { level, chapterIds: [values.chapter] } : null;
  if (level === 'multi_chapter') {
    return values.chapters.length >= 2 ? { level, chapterIds: values.chapters } : null;
  }
  return { level };
}

/** The scope as the schema wants to see it (also when incomplete, so the schema reports why). */
function rawScope(values: ScopeFormValues): unknown {
  if (values.scopeLevel === 'chapter') {
    return { level: 'chapter', chapterIds: values.chapter ? [values.chapter] : [] };
  }
  if (values.scopeLevel === 'multi_chapter') {
    return { level: 'multi_chapter', chapterIds: values.chapters };
  }
  return { level: values.scopeLevel };
}

export function toRoleInput(values: AssignFormValues): unknown {
  return {
    userId: values.userId,
    role: values.role,
    scope: rawScope(values),
    reason: values.reason.trim(),
  };
}

export function toSpecialInput(values: SpecialFormValues): unknown {
  return {
    userId: values.userId,
    permission: values.permission,
    scope: rawScope(values),
    startsAt: values.startDate
      ? sofiaWallTimeToIso(values.startDate, values.startTime || '00:00')
      : '',
    endsAt: values.endDate ? sofiaWallTimeToIso(values.endDate, values.endTime || '00:00') : '',
    reason: values.reason.trim(),
    approverId: values.approverId,
  };
}

/** Where a schema path shows in the form. */
function fieldFor(path: string, values: ScopeFormValues): string {
  switch (path) {
    case 'scope':
    case 'scope.level':
      return 'scopeLevel';
    case 'scope.chapterIds':
      return values.scopeLevel === 'multi_chapter' ? 'chapters' : 'chapter';
    case 'startsAt':
      return 'startDate';
    case 'endsAt':
      return 'endDate';
    default:
      return path;
  }
}

/**
 * A resolver that validates what the repository would receive (`build`) with the shared schema and
 * puts each message on the form field that shows it.
 */
export function schemaResolver<V extends FieldValues & ScopeFormValues>(
  schema: z.ZodType,
  build: (values: V) => unknown,
  refine?: (values: V, errors: Record<string, string>) => void,
): Resolver<V> {
  return (values) => {
    const messages: Record<string, string> = {};
    const result = schema.safeParse(build(values));
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = fieldFor(issue.path.join('.'), values);
        messages[field] ??= issue.message;
      }
    }
    refine?.(values, messages);
    if (Object.keys(messages).length === 0) return { values, errors: {} };
    const errors = Object.fromEntries(
      Object.entries(messages).map(([field, message]) => [field, { type: 'validation', message }]),
    );
    return { values: {}, errors: errors as never };
  };
}

/** Start now, end in `days`: the default window of a new special assignment. */
export function defaultWindow(
  now: Date,
  days = 30,
): Pick<SpecialFormValues, 'startDate' | 'startTime' | 'endDate' | 'endTime'> {
  const start = isoToSofiaWallTime(now);
  const end = isoToSofiaWallTime(new Date(now.getTime() + clampDuration(days) * 86_400_000));
  return { startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time };
}

/** The end that follows the start by `days` (a preset). */
export function endForPreset(
  startDate: string,
  startTime: string,
  days: number,
): { endDate: string; endTime: string } {
  const start = Date.parse(sofiaWallTimeToIso(startDate, startTime || '00:00'));
  const end = isoToSofiaWallTime(new Date(start + clampDuration(days) * 86_400_000));
  return { endDate: end.date, endTime: end.time };
}

/** The window in whole days (rounded up), or null when a date is missing. */
export function windowDays(
  values: Pick<SpecialFormValues, 'startDate' | 'startTime' | 'endDate' | 'endTime'>,
): number | null {
  if (!values.startDate || !values.endDate) return null;
  const start = Date.parse(sofiaWallTimeToIso(values.startDate, values.startTime || '00:00'));
  const end = Date.parse(sofiaWallTimeToIso(values.endDate, values.endTime || '00:00'));
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.ceil((end - start) / 86_400_000);
}

export interface FormProblem {
  /** The form field that shows the message, or null for the form-level alert. */
  field: string | null;
  /** An i18n key (the schema and repository keys are all i18n keys). */
  key: string;
  params: Record<string, string | number>;
}

/**
 * Turns a failed write into form problems: a known conflict or a validation error lands on the field
 * that shows it, everything else becomes the form-level message. Field names follow the form, not
 * the repository.
 */
export function problemsFromError(
  caught: unknown,
  conflictFields: Record<string, FormProblem> = {},
): FormProblem[] {
  if (isConflict(caught) && caught.reasonKey && conflictFields[caught.reasonKey]) {
    return [conflictFields[caught.reasonKey] as FormProblem];
  }
  if (isValidationError(caught)) {
    const out: FormProblem[] = [];
    for (const [path, key] of Object.entries(caught.fieldErrors)) {
      out.push({ field: path === '_form' ? null : formFieldForPath(path), key, params: {} });
    }
    if (caught.formErrorKey) out.push({ field: null, key: caught.formErrorKey, params: {} });
    return out;
  }
  const { key, params } = errorMessageKey(caught);
  return [{ field: null, key, params }];
}

function formFieldForPath(path: string): string {
  if (path.startsWith('scope')) return path.endsWith('chapterIds') ? 'chapter' : 'scopeLevel';
  if (path === 'startsAt') return 'startDate';
  if (path === 'endsAt') return 'endDate';
  return path;
}
