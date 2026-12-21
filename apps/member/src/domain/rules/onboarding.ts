import {
  AGE_BANDS,
  AVAILABILITY,
  INTERESTS,
  ONBOARDING_QUESTIONS,
  type AgeBand,
  type AudienceInsights,
  type RawAudienceInsights,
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

const INSIGHT_GROUPS = ['interests', 'availability', 'ageBands', 'helpOffers'] as const;
type InsightGroup = (typeof INSIGHT_GROUPS)[number];

/**
 * The k rule for audience insights (logic bug 7); a port of `internal.suppress_insights`, pinned
 * by the same cases as `85_accounts_onboarding.sql`:
 * - a population below k hides everything (`suppressed: true`);
 * - respondents below k hide every answer count (not the age bands, which come from birth dates);
 * - every cell below k is hidden;
 * - the four age bands are never merged: when exactly one band is hidden, the smallest visible
 *   one is hidden too, so the hidden number cannot be recovered from the total.
 */
export function suppressInsights(raw: RawAudienceInsights, k: number): AudienceInsights {
  const nullGroup = <K extends string>(group: Record<K, number>): Record<K, number | null> =>
    Object.fromEntries(Object.keys(group).map((key) => [key, null])) as Record<K, null>;
  const base = { chapterId: raw.chapterId, minGroupSize: k };

  if (raw.members < k) {
    return {
      ...base,
      members: null,
      respondents: null,
      interests: nullGroup(raw.interests),
      availability: nullGroup(raw.availability),
      ageBands: nullGroup(raw.ageBands),
      helpOffers: nullGroup(raw.helpOffers),
      suppressed: true,
    };
  }

  const lowRespondents = raw.respondents < k;
  const cells = <K extends string>(group: InsightGroup, counts: Record<K, number>) => {
    const out = {} as Record<K, number | null>;
    for (const key of Object.keys(counts) as K[]) {
      out[key] = counts[key] < k || (group !== 'ageBands' && lowRespondents) ? null : counts[key];
    }
    return out;
  };
  const ageBands = cells('ageBands', raw.ageBands);
  const hidden = AGE_BANDS.filter((band) => ageBands[band] === null);
  if (hidden.length === 1) {
    const smallest = AGE_BANDS.filter((band) => ageBands[band] !== null).sort(
      (a, b) => raw.ageBands[a] - raw.ageBands[b] || a.localeCompare(b),
    )[0];
    if (smallest) ageBands[smallest] = null;
  }
  return {
    ...base,
    members: raw.members,
    respondents: lowRespondents ? null : raw.respondents,
    interests: cells('interests', raw.interests),
    availability: cells('availability', raw.availability),
    ageBands,
    helpOffers: cells('helpOffers', raw.helpOffers),
    suppressed: false,
  };
}

function addCell(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
}

/**
 * Adds up what several chapters released, each chapter having been through `suppressInsights` on
 * its own (port of `internal.insights_add`): a cell stays null only while no chapter released it, so
 * (all chapters) minus (one chapter) reveals nothing a single-chapter call does not show.
 */
export function addInsights(a: AudienceInsights, b: AudienceInsights): AudienceInsights {
  const merge = <K extends string>(x: Record<K, number | null>, y: Record<K, number | null>) => {
    const out = {} as Record<K, number | null>;
    for (const key of Object.keys(x) as K[]) out[key] = addCell(x[key], y[key]);
    return out;
  };
  return {
    chapterId: null,
    minGroupSize: a.minGroupSize,
    members: addCell(a.members, b.members),
    respondents: addCell(a.respondents, b.respondents),
    interests: merge(a.interests, b.interests),
    availability: merge(a.availability, b.availability),
    ageBands: merge(a.ageBands, b.ageBands),
    helpOffers: merge(a.helpOffers, b.helpOffers),
    suppressed: a.suppressed && b.suppressed,
  };
}
