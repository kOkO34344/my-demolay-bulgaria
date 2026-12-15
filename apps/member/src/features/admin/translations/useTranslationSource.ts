import { useEvent, usePost, useResource } from '@/data/hooks';
import { LOCALES, type ID, type Locale, type LocalizedText, type TranslationState } from '@/domain';
import { TRANSLATION_FIELDS, translatedTitles } from '@/domain/rules/translations';

import type { TaskRef } from './translationView';

/** The stored text of one language: a value for every field of the item type ('' when empty). */
export type LocaleFields = Record<string, string>;

export interface TranslationSourceRecord {
  entityType: TaskRef['entityType'];
  entityId: ID;
  chapterId: ID | null;
  title: LocalizedText;
  status: Record<Locale, TranslationState>;
  fields: Record<Locale, LocaleFields>;
  /** False for an archived post or resource and a cancelled event. */
  editable: boolean;
  updatedAt: string;
}

export interface TranslationSource {
  record: TranslationSourceRecord | null;
  isPending: boolean;
  error: unknown;
  refetch: () => void;
}

function readFields(entityType: TaskRef['entityType'], value: object | undefined): LocaleFields {
  return Object.fromEntries(
    TRANSLATION_FIELDS[entityType].map((field) => {
      const raw: unknown = value ? Reflect.get(value, field) : undefined;
      return [field, typeof raw === 'string' ? raw : ''];
    }),
  );
}

/**
 * The current text of the item behind a translation task. The repository has no "get task text"
 * method, so the editor reads the item through the hook of its own type (`usePost`, `useEvent` or
 * `useResource`), which returns both languages to people who may translate it.
 */
export function useTranslationSource(task: TaskRef | null): TranslationSource {
  const post = usePost(task?.entityType === 'announcement' ? task.entityId : null);
  const event = useEvent(task?.entityType === 'event' ? task.entityId : null);
  const resource = useResource(task?.entityType === 'resource' ? task.entityId : null);
  if (!task) return { record: null, isPending: false, error: null, refetch: () => undefined };

  const build = (
    record: {
      chapterId: ID | null;
      translations: Partial<Record<Locale, object>>;
      translationStatus: Record<Locale, TranslationState>;
      updatedAt: string;
    },
    editable: boolean,
  ): TranslationSourceRecord => ({
    entityType: task.entityType,
    entityId: task.entityId,
    chapterId: record.chapterId,
    title: translatedTitles(record.translations),
    status: record.translationStatus,
    fields: Object.fromEntries(
      LOCALES.map((locale) => [locale, readFields(task.entityType, record.translations[locale])]),
    ) as Record<Locale, LocaleFields>,
    editable,
    updatedAt: record.updatedAt,
  });

  switch (task.entityType) {
    case 'announcement':
      return {
        record: post.data ? build(post.data, post.data.status !== 'archived') : null,
        isPending: post.isPending,
        error: post.error,
        refetch: () => void post.refetch(),
      };
    case 'event':
      return {
        record: event.data ? build(event.data, event.data.status !== 'cancelled') : null,
        isPending: event.isPending,
        error: event.error,
        refetch: () => void event.refetch(),
      };
    case 'resource':
      return {
        record: resource.data ? build(resource.data, resource.data.status !== 'archived') : null,
        isPending: resource.isPending,
        error: resource.error,
        refetch: () => void resource.refetch(),
      };
  }
}
