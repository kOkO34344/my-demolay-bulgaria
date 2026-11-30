import type {
  Announcement,
  AnnouncementInput,
  AnnouncementTranslation,
  Audience,
  AudienceScope,
  ID,
  Locale,
  PostPhoto,
} from '@/domain';
import { normalizeAudience } from '@/domain/rules/announcements';
import type { ScopeOptions } from '@/auth';

/**
 * Editor form values: both languages always present (empty strings while unwritten), so every
 * field is controlled. `toInput` drops empty languages and normalises the audience.
 */
export interface PostFormValues {
  translations: Record<Locale, AnnouncementTranslation>;
  audience: Audience;
  pinned: boolean;
  publicMirror: boolean;
  photos: PostPhoto[];
  attachments: Announcement['attachments'];
  relatedIds: ID[];
}

const EMPTY_TRANSLATION: AnnouncementTranslation = { title: '', summary: '', body: '' };

/** The narrowest audience the author may use, so a chapter officer starts on their chapter. */
export function defaultAudience(scopes: ScopeOptions): Audience {
  const [firstChapter] = scopes.chapterIds;
  if (firstChapter && !scopes.national) {
    return { scope: 'chapter', chapterIds: [firstChapter], visibility: 'all_members' };
  }
  return { scope: 'national', chapterIds: [], visibility: 'all_members' };
}

export function emptyPostForm(audience: Audience): PostFormValues {
  return {
    translations: { en: { ...EMPTY_TRANSLATION }, bg: { ...EMPTY_TRANSLATION } },
    audience,
    pinned: false,
    publicMirror: false,
    photos: [],
    attachments: [],
    relatedIds: [],
  };
}

export function postToForm(post: Announcement): PostFormValues {
  return {
    translations: {
      en: { ...EMPTY_TRANSLATION, ...post.translations.en },
      bg: { ...EMPTY_TRANSLATION, ...post.translations.bg },
    },
    audience: { ...post.audience, chapterIds: [...post.audience.chapterIds] },
    pinned: post.pinned,
    publicMirror: post.publicMirror.requested,
    photos: post.photos.map((photo) => ({ ...photo, alt: { ...photo.alt } })),
    attachments: post.attachments,
    relatedIds: post.relatedIds,
  };
}

export function toInput(values: PostFormValues): AnnouncementInput {
  const translations: AnnouncementInput['translations'] = {};
  for (const locale of ['en', 'bg'] as const) {
    const value = values.translations[locale];
    if (value.title.trim() || value.summary.trim() || value.body.trim()) {
      translations[locale] = value;
    }
  }
  const audience = normalizeAudience(values.audience);
  return {
    translations,
    audience,
    pinned: values.pinned,
    // Leadership-only posts never go public; the switch is hidden for them.
    publicMirror: values.publicMirror && audience.visibility === 'all_members',
    photos: values.photos,
    attachments: values.attachments,
    relatedIds: values.relatedIds,
  };
}

/** The audiences offered in the editor, keeping the post's current one even if no longer allowed. */
export function scopeChoices(scopes: ScopeOptions, current: AudienceScope | null): AudienceScope[] {
  const choices: AudienceScope[] = [];
  if (scopes.national) choices.push('national', 'europe');
  if (scopes.chapterIds.length > 0) choices.push('chapter');
  if (scopes.multiChapter) choices.push('multi_chapter');
  if (current && !choices.includes(current)) choices.push(current);
  return choices;
}
