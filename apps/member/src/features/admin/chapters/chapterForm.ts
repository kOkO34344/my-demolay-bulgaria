import type { Chapter, ChapterInput, ChapterStatus, LocalizedText } from '@/domain';
import { CHAPTER_DESCRIPTION_MAX } from '@/domain/schemas/chapters';

/** Longest slug (the database limit; the schema uses the same figure). */
export const SLUG_MAX = 60;

export { CHAPTER_DESCRIPTION_MAX };

/**
 * Form values: every field is a string so each input stays controlled. `toChapterInput` maps them
 * to what the repository validates. The image is not a field: it is carried through unchanged.
 */
export interface ChapterFormValues {
  slug: string;
  name: LocalizedText;
  city: LocalizedText;
  description: LocalizedText;
  /** '' when unknown, else an ISO date. */
  foundedAt: string;
  meeting: {
    schedule: LocalizedText;
    venue: LocalizedText;
    address: LocalizedText;
    notes: LocalizedText;
  };
  status: ChapterStatus;
  /** The stored image, kept as it is (decision 15). */
  imageUrl: string | null;
}

const EMPTY: LocalizedText = { en: '', bg: '' };

export function emptyChapterForm(): ChapterFormValues {
  return {
    slug: '',
    name: { ...EMPTY },
    city: { ...EMPTY },
    description: { ...EMPTY },
    foundedAt: '',
    meeting: {
      schedule: { ...EMPTY },
      venue: { ...EMPTY },
      address: { ...EMPTY },
      notes: { ...EMPTY },
    },
    status: 'active',
    imageUrl: null,
  };
}

/** Accepts a `Chapter` or a `ChapterDetail`: only the input fields are read. */
export function chapterToForm(chapter: Chapter): ChapterFormValues {
  return {
    slug: chapter.slug,
    name: { ...chapter.name },
    city: { ...chapter.city },
    description: { ...chapter.description },
    foundedAt: chapter.foundedAt ?? '',
    meeting: {
      schedule: { ...(chapter.meeting?.schedule ?? EMPTY) },
      venue: { ...(chapter.meeting?.venue ?? EMPTY) },
      address: { ...(chapter.meeting?.address ?? EMPTY) },
      notes: { ...(chapter.meeting?.notes ?? EMPTY) },
    },
    status: chapter.status,
    imageUrl: chapter.imageUrl,
  };
}

export function toChapterInput(values: ChapterFormValues): ChapterInput {
  const notes = values.meeting.notes;
  return {
    slug: values.slug,
    name: { ...values.name },
    city: { ...values.city },
    description: { ...values.description },
    foundedAt: values.foundedAt.trim() === '' ? null : values.foundedAt.trim(),
    meeting: {
      schedule: { ...values.meeting.schedule },
      venue: { ...values.meeting.venue },
      address: { ...values.meeting.address },
      notes: notes.en.trim() === '' && notes.bg.trim() === '' ? null : { ...notes },
    },
    status: values.status,
    imageUrl: values.imageUrl,
  };
}

/** The input of an existing chapter, as the status dialog re-sends it with a new status. */
export function chapterToInput(chapter: Chapter): ChapterInput {
  return toChapterInput(chapterToForm(chapter));
}

/**
 * "Suggest from English name": lowercase ASCII letters, digits and single hyphens, at most 60
 * characters, no hyphen at either end.
 */
export function suggestSlug(nameEn: string): string {
  return nameEn
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
}

const FIELD_ORDER = [
  'slug',
  'name',
  'city',
  'description',
  'foundedAt',
  'meeting',
  'status',
  'imageUrl',
] as const;

/** Names of the input fields that differ (the audit entry lists the same names). */
export function changedFields(before: ChapterInput, after: ChapterInput): string[] {
  return FIELD_ORDER.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}
