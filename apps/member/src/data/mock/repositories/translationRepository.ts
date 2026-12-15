import { zodFieldErrors } from '@/auth/schemas';
import {
  announcementTarget,
  can,
  canViewAnnouncement,
  canViewEvent,
  canViewResource,
  eventTarget,
  resourceTarget,
} from '@/auth/policy';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { TranslationRepository } from '@/data/repositories';
import { appendAudit, db, mockCall, requireSubject } from '@/data/store';
import {
  isTranslationComplete,
  titleWithFallback,
  toTranslationTask,
  TRANSLATION_FIELDS,
} from '@/domain/rules/translations';
import {
  translationFieldsSchema,
  translationReviewSchema,
  translationUpdateSchema,
} from '@/domain/schemas';
import {
  LOCALES,
  type Announcement,
  type Event,
  type ID,
  type Locale,
  type PolicyTarget,
  type Resource,
  type Subject,
  type TranslatableEntityType,
  type TranslationState,
  type TranslationTask,
  type TranslationTaskPage,
  type TranslationTaskQuery,
} from '@/domain';
import { clock } from '@/lib/clock';
import { assertNoFieldErrors, matchesSearch, msg, validateInput } from '../helpers';

/**
 * Translation administration queue — emulated FastAPI endpoints for bilingual content
 * (announcements, events, resources).
 *  - listTasks: items whose scope the subject may translate (translation.create) or review
 *    (translation.review). Default (no `state`): items with a language that is missing or needs
 *    review; `state: 'all'`: every item; a concrete state: items with that state (in `locale`, or in
 *    any language when no locale is given). Archived / cancelled items are not translatable.
 *  - updateTranslation: saves one COMPLETE language version (translation.create in scope). The state
 *    becomes 'needs_review' unless `state: 'reviewed'` is requested (translation.review in scope);
 *    an unchanged text keeps its previous state.
 *  - markReviewed: marks one complete language version as reviewed (translation.review in scope).
 * Every change is audited under the source entity type and the raw entity id, with metadata
 * `{entityType, locale, state}`. markReviewed refuses a language whose last editor is the caller
 * (four-eyes) unless the caller holds `system.manage`.
 */

type TranslatableEntity =
  | { entityType: 'announcement'; record: Announcement }
  | { entityType: 'event'; record: Event }
  | { entityType: 'resource'; record: Resource };

const STATE_ORDER: Record<TranslationState, number> = { missing: 0, needs_review: 1, reviewed: 2 };

function targetOf(entity: TranslatableEntity): PolicyTarget {
  switch (entity.entityType) {
    case 'announcement':
      return announcementTarget(entity.record);
    case 'event':
      return eventTarget(entity.record);
    case 'resource':
      return resourceTarget(entity.record);
  }
}

/** Archived announcements/resources and cancelled events are frozen. */
function isEditable(entity: TranslatableEntity): boolean {
  switch (entity.entityType) {
    case 'announcement':
      return entity.record.status !== 'archived';
    case 'event':
      return entity.record.status !== 'cancelled';
    case 'resource':
      return entity.record.status !== 'archived';
  }
}

function canView(subject: Subject, entity: TranslatableEntity): boolean {
  switch (entity.entityType) {
    case 'announcement':
      return canViewAnnouncement(subject, entity.record);
    case 'event':
      return canViewEvent(subject, entity.record);
    case 'resource':
      return canViewResource(subject, entity.record);
  }
}

function canTranslate(subject: Subject, entity: TranslatableEntity): boolean {
  const target = targetOf(entity);
  return can(subject, 'translation.create', target) || can(subject, 'translation.review', target);
}

function allEntities(): TranslatableEntity[] {
  return [
    ...db.list('announcements').map((record) => ({ entityType: 'announcement' as const, record })),
    ...db.list('events').map((record) => ({ entityType: 'event' as const, record })),
    ...db.list('resources').map((record) => ({ entityType: 'resource' as const, record })),
  ];
}

function findEntity(entityType: TranslatableEntityType, entityId: ID): TranslatableEntity | null {
  switch (entityType) {
    case 'announcement': {
      const record = db.get('announcements', entityId);
      return record ? { entityType, record } : null;
    }
    case 'event': {
      const record = db.get('events', entityId);
      return record ? { entityType, record } : null;
    }
    case 'resource': {
      const record = db.get('resources', entityId);
      return record ? { entityType, record } : null;
    }
  }
}

/** Loads an entity the subject may translate; never leaks existence of invisible items. */
function requireTranslatable(
  subject: Subject,
  entityType: TranslatableEntityType,
  entityId: ID,
): TranslatableEntity {
  const entity = findEntity(entityType, entityId);
  if (!entity || (!canTranslate(subject, entity) && !canView(subject, entity))) {
    throw new NotFoundError(entityType, entityId);
  }
  return entity;
}

function save(entity: TranslatableEntity): void {
  switch (entity.entityType) {
    case 'announcement':
      db.upsert('announcements', entity.record);
      return;
    case 'event':
      db.upsert('events', entity.record);
      return;
    case 'resource':
      db.upsert('resources', entity.record);
      return;
  }
}

function withLocale(
  entity: TranslatableEntity,
  locale: Locale,
  fields: Record<string, string>,
  state: TranslationState,
  touch: boolean,
): TranslatableEntity {
  const translationStatus = { ...entity.record.translationStatus, [locale]: state };
  const updatedAt = touch ? clock.nowIso() : entity.record.updatedAt;
  const text = (field: string): string => fields[field] ?? '';
  switch (entity.entityType) {
    case 'announcement':
      return {
        entityType: 'announcement',
        record: {
          ...entity.record,
          translations: {
            ...entity.record.translations,
            [locale]: { title: text('title'), summary: text('summary'), body: text('body') },
          },
          translationStatus,
          updatedAt,
        },
      };
    case 'event':
      return {
        entityType: 'event',
        record: {
          ...entity.record,
          translations: {
            ...entity.record.translations,
            [locale]: {
              title: text('title'),
              summary: text('summary'),
              description: text('description'),
            },
          },
          translationStatus,
          updatedAt,
        },
      };
    case 'resource':
      return {
        entityType: 'resource',
        record: {
          ...entity.record,
          translations: {
            ...entity.record.translations,
            [locale]: { title: text('title'), description: text('description') },
          },
          translationStatus,
          updatedAt,
        },
      };
  }
}

function readField(value: object, field: string): string {
  const raw: unknown = Reflect.get(value, field);
  return typeof raw === 'string' ? raw : '';
}

/** The stored fields of one language version ('' for missing fields). */
function currentFields(entity: TranslatableEntity, locale: Locale): Record<string, string> {
  const value: object = entity.record.translations[locale] ?? {};
  return Object.fromEntries(
    TRANSLATION_FIELDS[entity.entityType].map((field) => [field, readField(value, field)]),
  );
}

function sameText(entity: TranslatableEntity, locale: Locale, fields: Record<string, string>) {
  const current = currentFields(entity, locale);
  return TRANSLATION_FIELDS[entity.entityType].every(
    (field) => (current[field] ?? '').trim() === (fields[field] ?? '').trim(),
  );
}

function taskOf(entity: TranslatableEntity): TranslationTask {
  return toTranslationTask(entity.entityType, entity.record);
}

function matchesState(task: TranslationTask, query: TranslationTaskQuery): boolean {
  const locales: readonly Locale[] =
    query.locale && query.locale !== 'all' ? [query.locale] : LOCALES;
  if (query.state === 'all') return true;
  if (query.state === undefined) return locales.some((l) => task.locales[l] !== 'reviewed');
  return locales.some((l) => task.locales[l] === query.state);
}

function urgency(task: TranslationTask): number {
  return Math.min(...LOCALES.map((l) => STATE_ORDER[task.locales[l]]));
}

function auditTranslation(
  subject: Subject,
  action: 'translation.updated' | 'translation.reviewed',
  entity: TranslatableEntity,
  locale: Locale,
  state: TranslationState,
): void {
  const verb = action === 'translation.updated' ? 'translationUpdated' : 'translationReviewed';
  appendAudit(subject, {
    action,
    entityType: entity.entityType,
    entityId: entity.record.id,
    chapterId: entity.record.chapterId,
    summary: msg(`messages.audit.${verb}${locale === 'en' ? 'En' : 'Bg'}`, {
      title: titleWithFallback(entity.record.translations),
    }),
    metadata: { entityType: entity.entityType, locale, state },
  });
}

/**
 * Who last edited a language: the actor of the newest `translation.updated` entry for it. Reads
 * both audit shapes (source entity type plus raw id, and the older entity type `translation` with
 * id `type:id`).
 */
function lastEditorOf(entity: TranslatableEntity, locale: Locale): ID | null {
  const legacyId = `${entity.entityType}:${entity.record.id}`;
  const entry = db
    .find(
      'auditLog',
      (e) =>
        e.action === 'translation.updated' &&
        e.metadata['locale'] === locale &&
        ((e.entityType === entity.entityType && e.entityId === entity.record.id) ||
          (e.entityType === 'translation' && e.entityId === legacyId)),
    )
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))[0];
  return entry?.actorId ?? null;
}

const QUERY_KEYS = ['state', 'entityType', 'locale', 'search', 'limit', 'offset'] as const;
const MAX_SEARCH = 160;

/** Validates the list query like `list_translation_tasks` and applies the defaults. */
function parseQuery(query: TranslationTaskQuery): {
  filter: TranslationTaskQuery;
  limit: number;
  offset: number;
} {
  const invalid = () => new ValidationError({}, 'integration.errors.invalidQuery');
  if (Object.keys(query).some((key) => !(QUERY_KEYS as readonly string[]).includes(key))) {
    throw invalid();
  }
  const limit = query.limit ?? 50;
  const offset = query.offset ?? 0;
  const search = query.search?.trim() ?? '';
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid();
  if (!Number.isInteger(offset) || offset < 0) throw invalid();
  if (search.length > MAX_SEARCH) throw invalid();
  const oneOf = (value: unknown, allowed: readonly string[]) =>
    value === undefined || (typeof value === 'string' && allowed.includes(value));
  if (
    !oneOf(query.state, ['all', 'missing', 'needs_review', 'reviewed']) ||
    !oneOf(query.entityType, ['all', 'announcement', 'event', 'resource']) ||
    !oneOf(query.locale, ['all', 'en', 'bg'])
  ) {
    throw invalid();
  }
  return { filter: { ...query, search }, limit, offset };
}

export function createMockTranslationRepository(): TranslationRepository {
  return {
    listTasks: (query = {}) =>
      mockCall((): TranslationTaskPage => {
        const subject = requireSubject();
        if (!can(subject, 'translation.create') && !can(subject, 'translation.review')) {
          throw new ForbiddenError('permission_denied', 'translation.create');
        }
        const { filter, limit, offset } = parseQuery(query);
        const matches = allEntities()
          .filter((entity) => isEditable(entity) && canTranslate(subject, entity))
          .filter(
            (entity) =>
              !filter.entityType ||
              filter.entityType === 'all' ||
              entity.entityType === filter.entityType,
          )
          .map(taskOf)
          .filter((task) => matchesState(task, filter))
          .filter((task) => matchesSearch(filter.search, task.title, task.entityId))
          .sort(
            (a, b) =>
              urgency(a) - urgency(b) ||
              b.updatedAt.localeCompare(a.updatedAt) ||
              a.id.localeCompare(b.id),
          );
        return { items: matches.slice(offset, offset + limit), total: matches.length };
      }),

    updateTranslation: (input) =>
      mockCall((): TranslationTask => {
        const subject = requireSubject();
        const data = validateInput(translationUpdateSchema, input);
        const entity = requireTranslatable(subject, data.entityType, data.entityId);
        const target = targetOf(entity);
        if (!can(subject, 'translation.create', target)) {
          throw new ForbiddenError('permission_denied', 'translation.create');
        }
        if (data.state === 'reviewed' && !can(subject, 'translation.review', target)) {
          throw new ForbiddenError('permission_denied', 'translation.review');
        }
        if (!isEditable(entity)) throw new ConflictError('messages.errors.notEditable');
        const allowed: readonly string[] = TRANSLATION_FIELDS[data.entityType];
        if (Object.keys(data.fields).some((key) => !allowed.includes(key))) {
          throw new ValidationError({}, 'integration.errors.unknownField');
        }
        const parsed = translationFieldsSchema(data.entityType).safeParse(data.fields);
        if (!parsed.success) {
          assertNoFieldErrors(
            Object.fromEntries(
              Object.entries(zodFieldErrors(parsed.error)).map(([path, key]) => [
                `fields.${path}`,
                key,
              ]),
            ),
            'integration.errors.invalidFields',
          );
        }
        const fields: Record<string, string> = parsed.data ?? {};
        const previous = entity.record.translationStatus[data.locale];
        const unchanged = sameText(entity, data.locale, fields);
        const state: TranslationState =
          data.state ?? (unchanged && previous !== 'missing' ? previous : 'needs_review');
        if (unchanged && state === previous) return taskOf(entity);
        const updated = withLocale(entity, data.locale, fields, state, !unchanged);
        db.transaction(() => {
          save(updated);
          // New text, a version re-opened for review, or a save that also approves it.
          const approves = state === 'reviewed' && previous !== 'reviewed';
          if (!unchanged || state === 'needs_review' || approves) {
            auditTranslation(subject, 'translation.updated', updated, data.locale, state);
          }
          if (approves) {
            auditTranslation(subject, 'translation.reviewed', updated, data.locale, state);
          }
        });
        return taskOf(updated);
      }),

    markReviewed: (input) =>
      mockCall((): TranslationTask => {
        const subject = requireSubject();
        const data = validateInput(translationReviewSchema, input);
        const entity = requireTranslatable(subject, data.entityType, data.entityId);
        if (!can(subject, 'translation.review', targetOf(entity))) {
          throw new ForbiddenError('permission_denied', 'translation.review');
        }
        if (!isEditable(entity)) throw new ConflictError('messages.errors.notEditable');
        const value = entity.record.translations[data.locale];
        if (!isTranslationComplete(data.entityType, value)) {
          throw new ConflictError('messages.errors.translationIncomplete');
        }
        if (entity.record.translationStatus[data.locale] === 'reviewed') return taskOf(entity);
        if (
          lastEditorOf(entity, data.locale) === subject.userId &&
          !can(subject, 'system.manage')
        ) {
          throw new ForbiddenError('self_action', undefined, 'integration.errors.selfReview');
        }
        const fields = currentFields(entity, data.locale);
        const reviewed = withLocale(entity, data.locale, fields, 'reviewed', false);
        db.transaction(() => {
          save(reviewed);
          auditTranslation(subject, 'translation.reviewed', reviewed, data.locale, 'reviewed');
        });
        return taskOf(reviewed);
      }),
  };
}
