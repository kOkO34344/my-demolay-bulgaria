import { describe, expect, it } from 'vitest';

import { i18n } from '@/i18n';

import { prefillFromDay } from './obligatoryPrefill';

const translate = (key: string, lng: 'en' | 'bg') => i18n.t(key, { lng });

describe('prefillFromDay', () => {
  it('fills category, tag, titles and summaries in both languages', () => {
    const values = prefillFromDay('comfort', translate);
    expect(values?.category).toBe('service');
    expect(values?.obligatoryDay).toBe('comfort');
    expect(values?.translations.en.title).toBe('Day of Comfort');
    expect(values?.translations.bg.title).toBe('Ден на комфорта');
    expect(values?.translations.en.summary).not.toBe('');
    expect(values?.translations.bg.summary).not.toBe('');
  });

  it('returns null for unknown or missing ids', () => {
    expect(prefillFromDay('nope', translate)).toBeNull();
    expect(prefillFromDay(null, translate)).toBeNull();
    expect(prefillFromDay(undefined, translate)).toBeNull();
  });
});
