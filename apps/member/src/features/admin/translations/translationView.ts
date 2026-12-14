import {
  LOCALES,
  TRANSLATABLE_ENTITY_TYPES,
  TRANSLATION_STATES,
  type ID,
  type Locale,
  type TranslatableEntityType,
  type TranslationState,
  type TranslationTaskQuery,
} from '@/domain';
import { TRANSLATION_FIELDS, translationLimit } from '@/domain/rules/translations';

/** Rows per page of the queue (the repository pages with `limit` and `offset`). */
export const TRANSLATIONS_PAGE_SIZE = 25;
/** The repository refuses search text longer than this. */
export const TRANSLATION_SEARCH_MAX = 160;

/** A queue item, as written in `?task=<type:entityId>`. */
export interface TaskRef {
  entityType: TranslatableEntityType;
  entityId: ID;
}

/** `work` is the repository default: items with a language that is missing or needs review. */
export type TranslationStateFilter = 'work' | 'all' | TranslationState;

/** The queue's URL state: `?state=&type=&locale=&q=&page=&task=`. */
export interface TranslationUrlState {
  state: TranslationStateFilter;
  type: TranslatableEntityType | 'all';
  locale: Locale | 'all';
  q: string;
  /** 1-based. */
  page: number;
  /** The item of the open editor, or null. */
  task: TaskRef | null;
}

export const DEFAULT_TRANSLATION_URL_STATE: TranslationUrlState = {
  state: 'work',
  type: 'all',
  locale: 'all',
  q: '',
  page: 1,
  task: null,
};

export const STATE_FILTERS: readonly TranslationStateFilter[] = [
  'work',
  'all',
  ...TRANSLATION_STATES,
];

/** `${entityType}:${entityId}`, the id the repository gives a task. */
export function taskKey(entityType: TranslatableEntityType, entityId: ID): string {
  return `${entityType}:${entityId}`;
}

/** The inverse of `taskKey`; null for anything that is not a known type with an id. */
export function parseTaskKey(value: string | null | undefined): TaskRef | null {
  if (!value) return null;
  const at = value.indexOf(':');
  if (at <= 0) return null;
  const entityType = value.slice(0, at);
  const entityId = value.slice(at + 1).trim();
  if (!entityId) return null;
  const known = TRANSLATABLE_ENTITY_TYPES.find((type) => type === entityType);
  return known ? { entityType: known, entityId } : null;
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function parseTaskQuery(params: URLSearchParams): TranslationUrlState {
  const page = Number.parseInt(params.get('page') ?? '1', 10);
  return {
    state: oneOf(params.get('state'), STATE_FILTERS, 'work'),
    type: oneOf(params.get('type'), TRANSLATABLE_ENTITY_TYPES, 'all' as const),
    locale: oneOf(params.get('locale'), LOCALES, 'all' as const),
    q: (params.get('q') ?? '').trim().slice(0, TRANSLATION_SEARCH_MAX),
    page: Number.isFinite(page) && page > 1 ? page : 1,
    task: parseTaskKey(params.get('task')),
  };
}

/** Defaults are left out so that the URL stays short and linkable. */
export function serializeTaskQuery(state: TranslationUrlState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.state !== 'work') params.set('state', state.state);
  if (state.type !== 'all') params.set('type', state.type);
  if (state.locale !== 'all') params.set('locale', state.locale);
  if (state.q) params.set('q', state.q);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.task) params.set('task', taskKey(state.task.entityType, state.task.entityId));
  return params;
}

/** The repository query for the URL state (`task` is not a list filter). */
export function toTranslationQuery(state: TranslationUrlState): TranslationTaskQuery {
  return {
    limit: TRANSLATIONS_PAGE_SIZE,
    offset: (state.page - 1) * TRANSLATIONS_PAGE_SIZE,
    ...(state.state !== 'work' ? { state: state.state } : {}),
    ...(state.type !== 'all' ? { entityType: state.type } : {}),
    ...(state.locale !== 'all' ? { locale: state.locale } : {}),
    ...(state.q ? { search: state.q } : {}),
  };
}

/** Any list filter (search included) differs from the default view. */
export function hasActiveTranslationFilters(state: TranslationUrlState): boolean {
  return state.state !== 'work' || state.type !== 'all' || state.locale !== 'all' || state.q !== '';
}

/** The fields of one language version of an item, in editing order. */
export function fieldsFor(entityType: TranslatableEntityType): readonly string[] {
  return TRANSLATION_FIELDS[entityType];
}

/** Longest allowed text of a field: title 160, summary 300, body and event description 20000, resource description 5000. */
export function limitFor(entityType: TranslatableEntityType, field: string): number {
  return translationLimit(entityType, field);
}

/**
 * Whether "Mark reviewed" is offered for a language. Only a language that awaits review is offered,
 * and not to the person who last edited it (four-eyes), unless they may administer the system.
 * The server decides again.
 */
export function canOfferReview(
  state: TranslationState,
  lastEditorIsMe: boolean,
  isSysadmin: boolean,
): boolean {
  return state === 'needs_review' && (isSysadmin || !lastEditorIsMe);
}
