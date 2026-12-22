import {
  AVAILABILITY,
  INTERESTS,
  ONBOARDING_QUESTIONS,
  type AgeBand,
  type ISODate,
  type MemberType,
  type OnboardingAnswers,
} from '@/domain';

import { ageOn } from './members';

/** Age band for event planning, from the date of birth (null when unknown). */
export function ageBandOf(birthDate: ISODate | null, now: Date): AgeBand | null {
  const age = ageOn(birthDate, now);
  if (age === null || age < 0) return null;
  if (age < 18) return '14_17';
  if (age < 21) return '18_20';
  if (age < 30) return '21_29';
  return '30_plus';
}

/**
 * Field errors (i18n keys) for a questionnaire answered as `memberType`: required questions need
 * at least one choice, and only the options offered to that type are accepted.
 */
export function onboardingAnswerErrors(
  memberType: MemberType,
  answers: OnboardingAnswers,
): Record<string, string> {
  const questions = ONBOARDING_QUESTIONS[memberType];
  const errors: Record<string, string> = {};
  const unknown = (values: readonly string[], allowed: readonly string[]) =>
    values.some((value) => !allowed.includes(value));

  if (questions.interests === null) {
    if (answers.interests.length > 0) errors.interests = 'validation.invalid';
  } else if (unknown(answers.interests, INTERESTS)) {
    errors.interests = 'validation.invalid';
  } else if (questions.interests.required && answers.interests.length === 0) {
    errors.interests = 'onboarding.errors.pickOne';
  }

  if (unknown(answers.availability, AVAILABILITY)) {
    errors.availability = 'validation.invalid';
  } else if (questions.availability.required && answers.availability.length === 0) {
    errors.availability = 'onboarding.errors.pickOne';
  }

  if (unknown(answers.helpOffers, questions.helpOffers)) errors.helpOffers = 'validation.invalid';
  return errors;
}

/** Smallest group that is ever shown (`INSIGHTS_MIN_GROUP`, k = 5). */
export const INSIGHTS_MIN_GROUP = 5;

/** Exact counts before suppression. */
export interface RawInsights {
  members: number;
  respondents: number;
  interests: Record<string, number>;
  availability: Record<string, number>;
  ageBands: Record<string, number>;
  helpOffers: Record<string, number>;
}

/** The counts after suppression: `null` is a hidden number. */
export interface SuppressedInsights {
  members: number | null;
  respondents: number | null;
  interests: Record<string, number | null>;
  availability: Record<string, number | null>;
  ageBands: Record<string, number | null>;
  helpOffers: Record<string, number | null>;
  suppressed: boolean;
}

const GROUPS = ['interests', 'availability', 'ageBands', 'helpOffers'] as const;

function hideAll(cells: Record<string, number>): Record<string, number | null> {
  return Object.fromEntries(Object.keys(cells).map((key) => [key, null]));
}

/**
 * Port of `internal.suppress_insights` (supabase/migrations/..._accounts_internal.sql): k-anonymity
 * for audience insights (logic bug 7). A population under k hides everything; otherwise a cell
 * under k is hidden (every cell but the age bands also when the respondents are under k), and when
 * exactly one age band is hidden the smallest remaining band is hidden too, so the hidden number
 * cannot be recovered from the total.
 */
export function suppressInsights(
  raw: RawInsights,
  k: number = INSIGHTS_MIN_GROUP,
): SuppressedInsights {
  if (raw.members < k) {
    return {
      members: null,
      respondents: null,
      interests: hideAll(raw.interests),
      availability: hideAll(raw.availability),
      ageBands: hideAll(raw.ageBands),
      helpOffers: hideAll(raw.helpOffers),
      suppressed: true,
    };
  }
  const out: SuppressedInsights = {
    members: raw.members,
    respondents: raw.respondents < k ? null : raw.respondents,
    interests: {},
    availability: {},
    ageBands: {},
    helpOffers: {},
    suppressed: false,
  };
  for (const group of GROUPS) {
    const cells: Record<string, number | null> = {};
    let hidden = 0;
    for (const [key, count] of Object.entries(raw[group])) {
      if (count < k || (group !== 'ageBands' && raw.respondents < k)) {
        cells[key] = null;
        hidden += 1;
      } else {
        cells[key] = count;
      }
    }
    if (group === 'ageBands' && hidden === 1) {
      const smallest = Object.entries(raw[group])
        .filter(([key]) => cells[key] !== null)
        .sort(([ka, a], [kb, b]) => a - b || (ka < kb ? -1 : 1))[0];
      if (smallest) cells[smallest[0]] = null;
    }
    out[group] = cells;
  }
  return out;
}
