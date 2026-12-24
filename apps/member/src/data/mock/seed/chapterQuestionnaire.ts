import type { QuestionnaireResponseRecord } from '@/data/store/schema';
import type { Event, ID, QuestionnaireInput } from '@/domain';
import { emptyQuestionnaireInput } from '@/domain/rules';

import { ago, dateAgo, type SeedContext } from './context';

/**
 * Two fictional answers about the first chapter (they differ on purpose, so the administrator has
 * something to compare) and one about the second. The demo members `u-member` and `x-` accounts
 * have not answered, so their Home shows the card once the administrator switches it on.
 */
export function seedChapterQuestionnaire(
  ctx: SeedContext,
  upcomingChapterEvent: Event | undefined,
  ids: { secretary: ID; chairman: ID; other: { userId: ID; chapterId: ID } | null },
): QuestionnaireResponseRecord[] {
  const row = (
    userId: ID,
    chapterId: ID,
    input: Partial<QuestionnaireInput>,
    daysAgo: number,
  ): QuestionnaireResponseRecord => ({
    id: `${userId}:${chapterId}`,
    userId,
    chapterId,
    input: { ...emptyQuestionnaireInput(), ...input },
    updatedAt: ago(ctx, { days: daysAgo }),
  });
  const year = Number.parseInt(dateAgo(ctx, 0).slice(0, 4), 10);
  const records = [
    row(
      ids.secretary,
      'ch-1',
      {
        meetingDay: 'tuesday',
        meetingTime: '18:30',
        meetingPlace: 'Читалище „Пример“ (измислено)',
        meetingAddress: 'ул. „Измислена“ 12, Измислен град',
        foundedYear: year - 12,
        contactEmail: 'obitel@example.org',
        plannedEvents: [
          { date: `${year}-10-17`, title: 'Есенен поход (пример)', place: 'Измислена хижа' },
          { date: `${year}-12-05`, title: 'Коледен базар (пример)', place: null },
        ],
        wrongEventIds: upcomingChapterEvent ? [upcomingChapterEvent.id] : [],
        eventsNote: 'Началният час е различен от показания (пример).',
        mayContact: true,
      },
      3,
    ),
    row(
      ids.chairman,
      'ch-1',
      {
        meetingDay: 'wednesday',
        meetingTime: '19:00',
        meetingPlace: 'Салон „Пример“ (измислен)',
        description: 'Обител с активна работа по благотворителност (пример).',
        generalNote: 'Липсва снимка на обителта (пример).',
        mayContact: false,
      },
      1,
    ),
  ];
  if (ids.other) {
    records.push(
      row(
        ids.other.userId,
        ids.other.chapterId,
        { meetingPlace: 'Зала „Пример“ (измислена)', meetingDay: 'friday', meetingTime: '18:00' },
        2,
      ),
    );
  }
  return records;
}
