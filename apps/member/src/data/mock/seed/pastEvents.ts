import type { Event, EventCategory, EventDatePrecision, EventPhoto, ID } from '@/domain';
import { sofiaWallTimeToIso } from '@/i18n/format';

import { lt } from './context';

/**
 * Past events with photos (fictional). They show the demo what imported events of the old app look like: spread over 2021
 * to 2026, national and chapter, two with an assumed day (month precision) and several with three to six photos. The
 * dates are fixed calendar dates, so they stay in the past however late the demo is opened. The pictures are generated
 * here (small SVG gradients with a label); no real photo is used.
 */

const PALETTES: ReadonlyArray<readonly [string, string, string]> = [
  ['#1d4e89', '#5aa9e6', '#f2f6fa'],
  ['#7a1f3d', '#d96c8a', '#fbeff3'],
  ['#2f6b4f', '#8cc9a6', '#eef8f2'],
  ['#8a5a00', '#e8b84a', '#fdf6e3'],
  ['#4b3a8c', '#a59be0', '#f2effc'],
  ['#245b63', '#6fc1c9', '#ecf8f9'],
];

/** A generated placeholder picture as a data address: a gradient, a few shapes and a "Demo photo" label. */
export function placeholderPhoto(seed: number, label: string): string {
  const [dark, light, paper] = PALETTES[seed % PALETTES.length] as readonly [
    string,
    string,
    string,
  ];
  const shift = (seed * 37) % 100;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${dark}"/><stop offset="1" stop-color="${light}"/></linearGradient></defs>` +
    `<rect width="1200" height="800" fill="url(#g)"/>` +
    `<circle cx="${200 + shift * 6}" cy="${180 + (shift % 40) * 4}" r="${90 + (seed % 3) * 30}" fill="${paper}" fill-opacity="0.35"/>` +
    `<rect x="${60 + shift * 3}" y="520" width="520" height="220" rx="24" fill="${paper}" fill-opacity="0.25"/>` +
    `<path d="M0 700 Q300 ${560 + (seed % 5) * 20} 600 680 T1200 640 V800 H0Z" fill="${dark}" fill-opacity="0.45"/>` +
    `<text x="600" y="420" text-anchor="middle" font-family="sans-serif" font-size="56" font-weight="700" fill="${paper}">${label}</text>` +
    `</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

interface PastSeed {
  id: ID;
  chapterId: ID | null;
  category: EventCategory;
  /** Sofia calendar day; `endDay` for a multi-day event. */
  day: string;
  endDay?: string;
  time?: string;
  precision?: EventDatePrecision;
  organizerId: ID;
  photos: number;
  en: { title: string; summary: string; description: string };
  bg: { title: string; summary: string; description: string };
  place: [string, string];
  city: [string, string];
}

const PAST_SEEDS: PastSeed[] = [
  {
    id: 'ev-past-2021-leadership',
    chapterId: null,
    category: 'education',
    day: '2021-03-15',
    precision: 'month',
    organizerId: 'u-national-officer',
    photos: 4,
    en: {
      title: 'Spring leadership weekend',
      summary: 'A weekend of workshops on leading a chapter, with members from several cities.',
      description:
        'Workshops on planning a term, running a meeting and speaking to a group.\n\nThe exact day is not known; the event took place in the spring of 2021.',
    },
    bg: {
      title: 'Пролетен уикенд по лидерство',
      summary: 'Уикенд с работилници за водене на обител, с членове от няколко града.',
      description:
        'Работилници за планиране на мандат, водене на среща и говорене пред група.\n\nТочният ден не е известен; събитието се е състояло през пролетта на 2021 г.',
    },
    place: ['Mountain lodge (demo venue)', 'Планинска хижа (демо място)'],
    city: ['Borovets', 'Боровец'],
  },
  {
    id: 'ev-past-2021-installation',
    chapterId: 'ch-1',
    category: 'ceremony',
    day: '2021-10-16',
    time: '17:00',
    organizerId: 'u-officer',
    photos: 5,
    en: {
      title: 'Installation of officers',
      summary: 'The chapter installed its new officers in front of families and guests.',
      description: 'Formal ceremony followed by a short reception for families.',
    },
    bg: {
      title: 'Встъпване на длъжностните лица',
      summary: 'Обителта въведе новите си длъжностни лица пред семейства и гости.',
      description: 'Официална церемония, следвана от кратък прием за семействата.',
    },
    place: ['Chapter meeting hall (demo venue)', 'Зала на обителта (демо място)'],
    city: ['Sofia', 'София'],
  },
  {
    id: 'ev-past-2022-bowling',
    chapterId: 'ch-2',
    category: 'social',
    day: '2022-02-12',
    time: '18:30',
    organizerId: 'u-p03',
    photos: 3,
    en: {
      title: 'Winter bowling night',
      summary: 'A relaxed evening of bowling and pizza for members and friends.',
      description: 'Four teams played three rounds. Pizza and drinks were shared afterwards.',
    },
    bg: {
      title: 'Зимна вечер с боулинг',
      summary: 'Спокойна вечер с боулинг и пица за членове и приятели.',
      description: 'Четири отбора изиграха по три рунда. След това споделихме пица и напитки.',
    },
    place: ['Bowling hall (demo venue)', 'Боулинг зала (демо място)'],
    city: ['Plovdiv', 'Пловдив'],
  },
  {
    id: 'ev-past-2022-summer-camp',
    chapterId: null,
    category: 'education',
    day: '2022-07-20',
    endDay: '2022-07-23',
    time: '10:00',
    organizerId: 'u-national-officer',
    photos: 6,
    en: {
      title: 'National summer camp',
      summary:
        'Four days of sport, workshops and campfire evenings for members from every chapter.',
      description:
        'Morning sport, afternoon workshops and an evening programme each day.\n\nThe camp closed with a joint ceremony on the last evening.',
    },
    bg: {
      title: 'Национален летен лагер',
      summary: 'Четири дни спорт, работилници и вечери край огъня за членове от всички обители.',
      description:
        'Всеки ден: сутрешен спорт, следобедни работилници и вечерна програма.\n\nЛагерът завърши с обща церемония в последната вечер.',
    },
    place: ['Camp site (demo venue)', 'Къмпинг (демо място)'],
    city: ['Rila', 'Рила'],
  },
  {
    id: 'ev-past-2023-park',
    chapterId: 'ch-1',
    category: 'service',
    day: '2023-05-06',
    time: '09:30',
    organizerId: 'u-officer',
    photos: 4,
    en: {
      title: 'Park clean-up morning',
      summary: 'Members and parents cleaned the paths and benches of the city garden.',
      description: 'Gloves and bags were provided. Forty bags of waste were collected.',
    },
    bg: {
      title: 'Сутрин за почистване на парка',
      summary: 'Членове и родители почистиха алеите и пейките в градската градина.',
      description: 'Ръкавици и торби бяха осигурени. Събрахме четиридесет торби отпадъци.',
    },
    place: ['City garden (demo venue)', 'Градска градина (демо място)'],
    city: ['Sofia', 'София'],
  },
  {
    id: 'ev-past-2023-december',
    chapterId: 'ch-1',
    category: 'social',
    day: '2023-12-15',
    precision: 'month',
    organizerId: 'u-officer',
    photos: 2,
    en: {
      title: 'December chapter evening',
      summary: 'The end-of-year evening of the chapter, with a small gift exchange.',
      description: 'The exact day is not known; the evening took place in December 2023.',
    },
    bg: {
      title: 'Декемврийска вечер на обителта',
      summary: 'Вечерта в края на годината, с малък обмен на подаръци.',
      description: 'Точният ден не е известен; вечерта се е състояла през декември 2023 г.',
    },
    place: ['Chapter meeting hall (demo venue)', 'Зала на обителта (демо място)'],
    city: ['Sofia', 'София'],
  },
  {
    id: 'ev-past-2024-conference',
    chapterId: null,
    category: 'conference',
    day: '2024-04-13',
    time: '10:00',
    organizerId: 'u-national-officer',
    photos: 3,
    en: {
      title: 'Youth leadership conference',
      summary: 'A one-day conference with talks, panels and a closing dinner.',
      description: 'Three talks and a panel on service projects, followed by a closing dinner.',
    },
    bg: {
      title: 'Младежка конференция по лидерство',
      summary: 'Еднодневна конференция с изказвания, панели и вечеря в края.',
      description:
        'Три изказвания и панел за проекти със социална насоченост, последвани от вечеря.',
    },
    place: ['Conference hall (demo venue)', 'Конферентна зала (демо място)'],
    city: ['Sofia', 'София'],
  },
  {
    id: 'ev-past-2024-bazaar',
    chapterId: 'ch-4',
    category: 'fundraiser',
    day: '2024-09-28',
    time: '11:00',
    organizerId: 'u-b01',
    photos: 0,
    en: {
      title: 'Autumn charity bazaar',
      summary: 'A bazaar for the local children’s ward; no photos were kept.',
      description: 'Members sold handmade goods and baked treats for a local cause.',
    },
    bg: {
      title: 'Есенен благотворителен базар',
      summary: 'Базар в полза на местно детско отделение; не са запазени снимки.',
      description: 'Членовете продаваха ръчно изработени изделия и домашни сладки за местна кауза.',
    },
    place: ['Town square (demo venue)', 'Градски площад (демо място)'],
    city: ['Burgas', 'Бургас'],
  },
  {
    id: 'ev-past-2025-football',
    chapterId: 'ch-5',
    category: 'sports',
    day: '2025-06-14',
    time: '10:00',
    organizerId: 'u-t01',
    photos: 5,
    en: {
      title: 'Friendly football tournament',
      summary: 'Five teams from three chapters played a friendly tournament.',
      description: 'Round-robin matches in the morning and a final in the afternoon.',
    },
    bg: {
      title: 'Приятелски футболен турнир',
      summary: 'Пет отбора от три обители изиграха приятелски турнир.',
      description: 'Мачове на принципа „всеки срещу всеки“ сутринта и финал следобед.',
    },
    place: ['Sports ground (demo venue)', 'Спортно игрище (демо място)'],
    city: ['Veliko Tarnovo', 'Велико Търново'],
  },
  {
    id: 'ev-past-2026-founders',
    chapterId: null,
    category: 'ceremony',
    day: '2026-03-21',
    time: '16:00',
    organizerId: 'u-national-officer',
    photos: 3,
    en: {
      title: 'Founders’ Day gathering',
      summary: 'Members from every chapter met to mark the founding of the order in Bulgaria.',
      description: 'A short ceremony, a talk on the history of the order and a shared meal.',
    },
    bg: {
      title: 'Събиране за Деня на основателите',
      summary:
        'Членове от всички обители се събраха да отбележат основаването на ордена в България.',
      description: 'Кратка церемония, разказ за историята на ордена и общо хранене.',
    },
    place: ['Assembly hall (demo venue)', 'Заседателна зала (демо място)'],
    city: ['Sofia', 'София'],
  },
];

/** The fictional past events as stored events (published, no replies, organizer-only participant list). */
export function seedPastEvents(): Event[] {
  return PAST_SEEDS.map((s, index) => {
    const time = s.time ?? '18:00';
    const startsAt = sofiaWallTimeToIso(s.day, time);
    const endsAt = sofiaWallTimeToIso(s.endDay ?? s.day, s.endDay ? '16:00' : addHours(time, 3));
    const photos: EventPhoto[] = Array.from({ length: s.photos }, (_, n) => ({
      id: `${s.id}-photo-${n + 1}`,
      url: placeholderPhoto(index + n, `Demo photo ${n + 1}`),
      position: n + 1,
      caption:
        n === 0
          ? lt('Demo picture, generated for the prototype', 'Демо снимка, генерирана за прототипа')
          : lt('', ''),
    }));
    return {
      id: s.id,
      status: 'published',
      scope: s.chapterId ? 'chapter' : 'national',
      chapterId: s.chapterId,
      category: s.category,
      translations: { en: s.en, bg: s.bg },
      translationStatus: { en: 'reviewed', bg: 'reviewed' },
      startsAt,
      endsAt,
      location: {
        name: lt(s.place[0], s.place[1]),
        address: lt(`${s.city[0]} (fictional)`, `${s.city[1]} (измислен адрес)`),
        online: false,
        url: null,
      },
      organizerId: s.organizerId,
      capacity: null,
      registrationDeadline: null,
      participantVisibility: 'members',
      obligatoryDay: null,
      notes: [],
      cancelledReason: null,
      cancelledAt: null,
      publishedAt: startsAt,
      imageUrl: null,
      datePrecision: s.precision ?? 'exact',
      photos,
      photoCount: photos.length,
      createdBy: s.organizerId,
      createdAt: startsAt,
      updatedAt: startsAt,
      needsDetails: false,
      revision: 1,
      addedByMember: false,
    };
  });
}

function addHours(time: string, hours: number): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return `${String((h + hours) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
