import { describe, expect, it } from 'vitest';

import { buildCalendar } from './calendar';

const event = {
  id: 'ev-1',
  status: 'published' as const,
  translations: {
    en: { title: 'Meeting; open', summary: 'Sum', description: 'Line one\nLine two' },
    bg: { title: 'Среща', summary: 'Резюме', description: 'Описание' },
  },
  location: {
    name: { en: 'Hall', bg: 'Зала' },
    address: { en: '1 Street', bg: 'ул. 1' },
    online: true,
    url: 'https://meet.example.org/x',
  },
  startsAt: '2026-06-10T15:00:00.000Z',
  endsAt: '2026-06-10T17:30:00.000Z',
  updatedAt: '2026-06-01T08:00:00.000Z',
};
const now = '2026-06-02T09:00:00.000Z';

describe('buildCalendar', () => {
  it('builds an English file with escaped text, a sequence and the link', () => {
    const ics = buildCalendar(event, { language: 'en', now });
    expect(ics.fileName).toBe('demolay-ev-1.ics');
    expect(ics.mimeType).toBe('text/calendar');
    expect(ics.content).toContain('SUMMARY:Meeting\\; open\r\n');
    expect(ics.content).toContain('DTSTART:20260610T150000Z\r\n');
    expect(ics.content).toContain('DTSTAMP:20260602T090000Z\r\n');
    expect(ics.content).toContain(`SEQUENCE:${Date.parse(event.updatedAt) / 1000}\r\n`);
    expect(ics.content).toContain('LOCATION:Hall\\, 1 Street\r\n');
    expect(ics.content).toContain('URL:https://meet.example.org/x\r\n');
    expect(ics.content).toContain('STATUS:CONFIRMED');
  });

  it('uses the language, falls back to the other one and omits a redacted link', () => {
    const bg = buildCalendar(event, { language: 'bg', now });
    expect(bg.content).toContain('SUMMARY:Среща');
    const onlyEn = buildCalendar(
      {
        ...event,
        translations: { en: event.translations.en },
        location: { ...event.location, url: null },
      },
      { language: 'bg', now },
    );
    expect(onlyEn.content).toContain('SUMMARY:Meeting');
    expect(onlyEn.content).not.toContain('URL:');
  });

  it('marks a cancelled event and folds long lines at 75 octets', () => {
    const long = buildCalendar(
      {
        ...event,
        status: 'cancelled',
        translations: { en: { title: 'я'.repeat(80), summary: '', description: '' } },
      },
      { language: 'en', now },
    );
    expect(long.content).toContain('STATUS:CANCELLED');
    for (const line of long.content.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
  });
});
