import type { CalendarExport, Event, Locale } from '@/domain';

/**
 * The ".ics" builder shared by the mock and the Supabase adapter, so the same `EventView` gives
 * the same file on both. Pure: the language and the clock come in as arguments. SQL guarantees only
 * the redaction of `location.url` and `updatedAt`, which feeds `SEQUENCE`; everything else is here.
 */

const icsDate = (iso: string): string =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

const icsEscape = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Folds a content line at 75 octets (RFC 5545 §3.1) without splitting UTF-8 characters. */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export interface CalendarOptions {
  /** The text language of the file (the member's interface language). */
  language: Locale;
  /** `DTSTAMP`, an ISO timestamp. */
  now: string;
}

/** The `.ics` text for one event the caller may read (a draft is refused by the caller). */
export function buildCalendar(
  event: Pick<
    Event,
    'id' | 'status' | 'translations' | 'location' | 'startsAt' | 'endsAt' | 'updatedAt'
  >,
  { language, now }: CalendarOptions,
): CalendarExport {
  const tr = event.translations[language] ?? event.translations.en ?? event.translations.bg;
  const location = [event.location.name[language], event.location.address[language]]
    .filter((v) => v.trim().length > 0)
    .join(', ');
  const sequence = Math.max(0, Math.floor(Date.parse(event.updatedAt) / 1000)) || 0;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//My DeMolay Bulgaria//Member Portal prototype//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.id}@my-demolay-bulgaria.example.org`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(event.startsAt)}`,
    `DTEND:${icsDate(event.endsAt)}`,
    `SEQUENCE:${sequence}`,
    `SUMMARY:${icsEscape(tr?.title ?? event.id)}`,
    `DESCRIPTION:${icsEscape([tr?.summary, tr?.description].filter(Boolean).join('\n\n'))}`,
    ...(location ? [`LOCATION:${icsEscape(location)}`] : []),
    ...(event.location.online && event.location.url ? [`URL:${event.location.url}`] : []),
    `STATUS:${event.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return {
    fileName: `demolay-${event.id}.ics`,
    mimeType: 'text/calendar',
    content: `${lines.map(foldLine).join('\r\n')}\r\n`,
  };
}
