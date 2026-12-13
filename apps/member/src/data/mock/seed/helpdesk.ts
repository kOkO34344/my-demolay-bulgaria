import type { TicketRecord } from '@/data/store/schema';
import type { ID, TicketCategory, TicketMessage, TicketSide } from '@/domain';

import { ago, type SeedContext } from './context';

/**
 * Fictional helpdesk tickets (short, English and Bulgarian in one text). No seed notifications and
 * no seed audit entries: the notification counts of the officer screens stay pinned.
 * admin.demo sees 2 open, 1 answered and 1 closed.
 */

interface SeedMessage {
  side: TicketSide;
  authorId: ID;
  body: string;
  hoursAgo: number;
}

interface TicketSeed {
  id: ID;
  requesterId: ID;
  category: TicketCategory;
  subject: string;
  status: TicketRecord['status'];
  messages: SeedMessage[];
}

const ADMIN = 'u-admin';

const TICKETS: TicketSeed[] = [
  {
    id: 'tk-member-login',
    requesterId: 'u-member',
    category: 'account',
    subject: 'Cannot sign in after changing my phone / Не мога да вляза след смяна на телефона',
    status: 'answered',
    messages: [
      {
        side: 'requester',
        authorId: 'u-member',
        body: 'I changed my phone number and cannot sign in. / Смених телефонния си номер и не мога да вляза.',
        hoursAgo: 74,
      },
      {
        side: 'staff',
        authorId: ADMIN,
        body: 'Sign in with your e-mail address; the phone is only used for codes. / Влезте с имейл адреса си; телефонът се ползва само за кодове.',
        hoursAgo: 52,
      },
    ],
  },
  {
    id: 'tk-parent-link',
    requesterId: 'u-parent',
    category: 'data',
    subject: "My son's profile is not linked / Профилът на сина ми не е свързан",
    status: 'open',
    messages: [
      {
        side: 'requester',
        authorId: 'u-parent',
        body: "I cannot see my son's events. Please check the link between our profiles. / Не виждам събитията на сина ми. Проверете връзката между профилите ни.",
        hoursAgo: 120,
      },
    ],
  },
  {
    id: 'tk-treasurer-event',
    requesterId: 'u-treasurer',
    category: 'event',
    subject: 'Event date shown wrongly / Грешна дата на събитие',
    status: 'open',
    messages: [
      {
        side: 'requester',
        authorId: 'u-treasurer',
        body: 'The date of our fundraiser looks one day off. / Датата на нашата кампания изглежда с един ден разлика.',
        hoursAgo: 30,
      },
    ],
  },
  {
    id: 'tk-officer-export',
    requesterId: 'u-officer',
    category: 'technical',
    subject: 'Roster export does not download / Експортът на списъка не се изтегля',
    status: 'closed',
    messages: [
      {
        side: 'requester',
        authorId: 'u-officer',
        body: 'The roster export button does nothing. / Бутонът за експорт на списъка не работи.',
        hoursAgo: 240,
      },
      {
        side: 'staff',
        authorId: ADMIN,
        body: 'We fixed it; please try again. / Поправихме го; опитайте отново.',
        hoursAgo: 220,
      },
      {
        side: 'requester',
        authorId: 'u-officer',
        body: 'Works now, thank you. / Работи, благодаря.',
        hoursAgo: 200,
      },
    ],
  },
];

export function seedHelpdesk(
  ctx: SeedContext,
  chapterOf: (userId: ID) => ID | null,
): { tickets: TicketRecord[]; messages: TicketMessage[] } {
  const tickets: TicketRecord[] = [];
  const messages: TicketMessage[] = [];
  for (const seed of TICKETS) {
    const first = seed.messages[0];
    const last = seed.messages[seed.messages.length - 1];
    if (!first || !last) continue;
    tickets.push({
      id: seed.id,
      category: seed.category,
      subject: seed.subject,
      status: seed.status,
      requesterId: seed.requesterId,
      chapterId: chapterOf(seed.requesterId),
      createdAt: ago(ctx, { hours: first.hoursAgo }),
      updatedAt: ago(ctx, { hours: last.hoursAgo }),
      closedAt: seed.status === 'closed' ? ago(ctx, { hours: last.hoursAgo }) : null,
    });
    seed.messages.forEach((message, index) => {
      messages.push({
        id: `${seed.id}-m${index + 1}`,
        ticketId: seed.id,
        authorId: message.authorId,
        side: message.side,
        body: message.body,
        createdAt: ago(ctx, { hours: message.hoursAgo }),
      });
    });
  }
  return { tickets, messages };
}
