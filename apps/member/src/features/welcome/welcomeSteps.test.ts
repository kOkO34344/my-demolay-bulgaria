import { describe, expect, it } from 'vitest';

import { EXTRA_WELCOME_STEPS } from './extraSteps';
import {
  nextStep,
  resumeStep,
  storedStepOf,
  welcomeStepsFor,
  type WelcomeContext,
} from './welcomeSteps';

const adult: WelcomeContext = { hasPerson: true, isParent: false, missingFields: [] };

describe('welcomeStepsFor', () => {
  it('gives an adult claimant the five steps in order', () => {
    expect(welcomeStepsFor(adult)).toEqual(['confirm', 'photo', 'enrichment', 'questionnaire']);
  });

  it('adds the missing-data step only when the record lacks something', () => {
    expect(welcomeStepsFor({ ...adult, missingFields: ['birthDate'] })).toEqual([
      'confirm',
      'missing',
      'photo',
      'enrichment',
      'questionnaire',
    ]);
  });

  it('adds a birth date check after the data, only for a date that differs and is on file', () => {
    expect(welcomeStepsFor({ ...adult, confirmFields: ['birthDate'] })).toEqual([
      'confirm',
      'birthcheck',
      'photo',
      'enrichment',
      'questionnaire',
    ]);
    expect(
      welcomeStepsFor({ ...adult, missingFields: ['birthDate'], confirmFields: ['birthDate'] }),
    ).toEqual(['confirm', 'missing', 'photo', 'enrichment', 'questionnaire']);
    expect(storedStepOf('birthcheck')).toBe('confirm');
  });

  it('adds the chapter step after the enrichment questions for a person with no chapter', () => {
    expect(welcomeStepsFor({ ...adult, confirmFields: ['chapter', 'birthDate'] })).toEqual([
      'confirm',
      'birthcheck',
      'photo',
      'enrichment',
      'chapter',
      'questionnaire',
    ]);
    expect(
      welcomeStepsFor({
        hasPerson: false,
        isParent: true,
        missingFields: [],
        confirmFields: ['chapter'],
      }),
    ).toEqual(['photo', 'questionnaire']);
  });

  it('skips the first two steps for a member with no person record', () => {
    expect(welcomeStepsFor({ ...adult, hasPerson: false })).toEqual([
      'photo',
      'enrichment',
      'questionnaire',
    ]);
  });

  it('gives a parent the photo and the questionnaire, with no enrichment', () => {
    expect(welcomeStepsFor({ hasPerson: false, isParent: true, missingFields: [] })).toEqual([
      'photo',
      'questionnaire',
    ]);
  });

  it('inserts an extra step after enrichment, and not for a parent', () => {
    const extras = [{ id: 'chapter', after: 'enrichment' }] as const;
    expect(welcomeStepsFor({ ...adult, extras })).toEqual([
      'confirm',
      'photo',
      'enrichment',
      'chapter',
      'questionnaire',
    ]);
    expect(
      welcomeStepsFor({ hasPerson: false, isParent: true, missingFields: [], extras }),
    ).toEqual(['photo', 'questionnaire']);
  });

  it('has no extra steps in M2d', () => {
    expect(EXTRA_WELCOME_STEPS).toEqual([]);
  });
});

describe('resuming', () => {
  const steps = welcomeStepsFor({ ...adult, missingFields: ['phone'] });

  it('resumes at the stored step', () => {
    expect(resumeStep('confirm', steps)).toBe('confirm');
    expect(resumeStep('photo', steps)).toBe('photo');
    expect(resumeStep('enrichment', steps)).toBe('enrichment');
  });

  it('moves on when the stored step does not apply to the member', () => {
    expect(resumeStep('enrichment', ['photo', 'questionnaire'])).toBe('questionnaire');
    expect(resumeStep('chapter', steps)).toBe('questionnaire');
    expect(resumeStep('done', steps)).toBe('questionnaire');
  });

  it('stores the missing-data step as confirm and finds the next step', () => {
    expect(storedStepOf('missing')).toBe('confirm');
    expect(nextStep(steps, 'confirm')).toBe('missing');
    expect(nextStep(steps, 'missing')).toBe('photo');
    expect(nextStep(steps, 'questionnaire')).toBe('questionnaire');
  });
});
