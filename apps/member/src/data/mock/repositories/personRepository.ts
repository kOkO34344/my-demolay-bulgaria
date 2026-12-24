import { can } from '@/auth/policy';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { PersonRepository } from '@/data/repositories';
import { appendAudit, db, mockCall, requireSubject, type PersonRecordRow } from '@/data/store';
import type { ID, PageQuery, Paginated } from '@/domain';
import { mayBeAtLarge } from '@/domain/rules/people';
import { WAVE_ASSIGN_MAX } from '@/domain/rules/waves';
import { personQuerySchema, personUpdateSchema, waveAssignSchema } from '@/domain/schemas/people';
import type {
  ChapterPerson,
  EnrichmentView,
  PersonDetail,
  PersonQuery,
  PersonRestricted,
  PersonSummary,
} from '@/domain/types/people';
import { clock } from '@/lib/clock';

import { matchesSearch, paginate, validateInput } from '../helpers';
import {
  assertNational,
  auditText,
  chapterKindOf,
  contactOf,
  detailOf,
  memberOf,
  personNames,
  summaryOf,
} from '../services/people';

/**
 * People registry reads and writes — emulated RPCs `people_list`, `person_get`,
 * `person_restricted_get`, `person_update`, `person_set_wave`, `enrichment_list` and
 * `chapter_people_list`. The list and the core record never carry a restricted value; the
 * restricted record and the enrichment answers are read by `person.restricted.read` holders only,
 * and every such read, like every read of contact data, writes exactly one audit row (ids and
 * counts only, never a name, an email, a phone, a birth date or an answer).
 */

const DEFAULT_PAGE_SIZE = 25;

function personOrThrow(id: ID): PersonRecordRow {
  const person = db.get('personRecords', id);
  if (!person) throw new NotFoundError('person', id);
  return person;
}

function compareByName(a: PersonSummary, b: PersonSummary): number {
  return a.displayName.en.localeCompare(b.displayName.en, 'en') || a.id.localeCompare(b.id, 'en');
}

function matches(person: PersonRecordRow, summary: PersonSummary, query: PersonQuery): boolean {
  if (query.chapterId && person.chapterId !== query.chapterId) return false;
  if (query.memberType && query.memberType !== 'all' && summary.memberType !== query.memberType) {
    return false;
  }
  if (query.claimState && query.claimState !== 'all' && summary.claimState !== query.claimState) {
    return false;
  }
  if (query.wave && query.wave !== 'all') {
    if (query.wave === 'none' ? summary.wave !== null : summary.wave !== query.wave) return false;
  }
  if (query.noEmail && summary.hasEmail) return false;
  const names = personNames(person);
  return matchesSearch(
    query.search,
    names.display,
    names.first,
    names.last,
    person.demId,
    person.lastNameBg,
  );
}

function restrictedOf(personId: ID): PersonRestricted {
  const row = db.get('personRestricted', personId);
  const { id: _id, ...rest } = row ?? {
    id: personId,
    beliefAnswer: null,
    isMason: null,
    sponsorNames: [],
    sponsorLodge: null,
    sponsorLodgeTown: null,
    parent1Name: null,
    parent1Status: null,
    parent2Name: null,
    parent2Status: null,
    employerName: null,
    jobTitle: null,
    employerCity: null,
    spouseName: null,
    spouseJob: null,
    children: [],
    degreeDates: [],
    awards: [],
    advisoryCouncilHistory: [],
    diHistory: [],
    lccCourses: [],
    diSessions: [],
    socialNetworks: [],
    ledgerImport: null,
    extraColumns: {},
    personId,
  };
  return { ...rest, personId };
}

function applyUpdate(
  person: PersonRecordRow,
  input: ReturnType<typeof personUpdateSchema.parse>,
): {
  next: PersonRecordRow;
  fields: string[];
} {
  const next: PersonRecordRow = { ...person };
  const fields: string[] = [];
  const set = <K extends keyof PersonRecordRow>(key: K, value: PersonRecordRow[K] | undefined) => {
    if (value === undefined) return;
    if (JSON.stringify(person[key]) === JSON.stringify(value)) return;
    next[key] = value;
    fields.push(String(key));
  };
  set('firstNameEn', input.firstNameEn);
  set('middleNameEn', input.middleNameEn);
  set('lastNameEn', input.lastNameEn);
  set('firstNameBg', input.firstNameBg);
  set('middleNameBg', input.middleNameBg);
  set('lastNameBg', input.lastNameBg);
  set('chapterId', input.chapterId);
  set('memberType', input.memberType);
  set('diStatus', input.diStatus);
  set('advisorStatus', input.advisorStatus);
  set('positions', input.positions);
  set('email', input.email);
  set('phone', input.phone);
  set('addressLine', input.addressLine);
  set('city', input.city);
  set('postalCode', input.postalCode);
  set('country', input.country);
  set('birthDate', input.birthDate);
  set('demId', input.demId);
  return { next, fields };
}

const CONTACT_FIELDS = ['email', 'phone', 'addressLine', 'birthDate'];

export function createMockPersonRepository(): PersonRepository {
  return {
    list: (query) =>
      mockCall((): Paginated<PersonSummary> => {
        const subject = requireSubject();
        assertNational(subject, 'person.read');
        const data = validateInput(personQuerySchema, query);
        const now = clock.now();
        const rows = db
          .list('personRecords')
          .map((person) => ({ person, summary: summaryOf(person, now) }))
          .filter(({ person, summary }) => matches(person, summary, data as PersonQuery))
          .map(({ summary }) => summary);
        const sorted = rows.sort(
          data.sort === 'chapter'
            ? (a, b) =>
                a.chapterId.localeCompare(b.chapterId, 'en', { numeric: true }) ||
                compareByName(a, b)
            : data.sort === 'wave'
              ? (a, b) => (a.wave ?? 9) - (b.wave ?? 9) || compareByName(a, b)
              : compareByName,
        );
        return paginate(sorted, data.page, data.pageSize ?? DEFAULT_PAGE_SIZE);
      }),

    get: (id) =>
      mockCall((): PersonDetail => {
        const subject = requireSubject();
        assertNational(subject, 'person.read');
        const person = personOrThrow(id);
        appendAudit(subject, {
          action: 'person.viewed',
          entityType: 'person',
          entityId: id,
          chapterId: person.chapterId,
          summary: auditText('Viewed a person record', 'Прегледан запис на човек'),
        });
        return detailOf(person);
      }),

    getRestricted: (id) =>
      mockCall((): PersonRestricted => {
        const subject = requireSubject();
        // Masked existence: someone who cannot read people at all learns nothing about the id.
        if (!can(subject, 'person.read', { chapterId: null, level: 'national' })) {
          throw new NotFoundError('person', id);
        }
        if (!can(subject, 'person.restricted.read', { chapterId: null, level: 'national' })) {
          throw new ForbiddenError(
            'permission_denied',
            'person.restricted.read',
            'peopleDb.errors.restrictedForbidden',
          );
        }
        const person = personOrThrow(id);
        appendAudit(subject, {
          action: 'person.restricted_viewed',
          entityType: 'person',
          entityId: id,
          chapterId: person.chapterId,
          summary: auditText(
            'Viewed restricted person data',
            'Прегледани ограничени данни за човек',
          ),
        });
        return restrictedOf(id);
      }),

    update: (id, input) =>
      mockCall((): PersonDetail => {
        const subject = requireSubject();
        assertNational(subject, 'person.manage');
        const data = validateInput(personUpdateSchema, input);
        const person = personOrThrow(id);
        if (data.demId !== undefined && !can(subject, 'system.manage')) {
          throw new ForbiddenError('permission_denied', 'system.manage');
        }
        if (data.chapterId !== undefined) {
          const chapter = db.get('chapters', data.chapterId);
          if (!chapter)
            throw new ValidationError({ chapterId: 'messages.validation.unknownChapter' });
        }
        if (data.demId) {
          const taken = db.find('personRecords', (p) => p.demId === data.demId && p.id !== id);
          if (taken.length > 0) throw new ConflictError('peopleDb.errors.demIdTaken');
        }
        const { next, fields } = applyUpdate(person, data);
        if (person.claimedUserId && memberOf(person)) {
          // The member edits the account's contact fields on the profile (a claimed person's).
          if (fields.some((f) => CONTACT_FIELDS.includes(f))) {
            throw new ConflictError('peopleDb.errors.claimedContact');
          }
        }
        if (fields.length === 0) return detailOf(person);
        // A chapter of kind at_large holds advisors only (SQL: internal.at_large_guard).
        if (!mayBeAtLarge(chapterKindOf(next.chapterId), next.memberType)) {
          throw new ValidationError({ chapterId: 'peopleDb.errors.atLargeAdvisorsOnly' });
        }
        const touchedBirthDate = fields.includes('birthDate');
        const saved: PersonRecordRow = {
          ...next,
          birthDateSelfDeclared: touchedBirthDate ? false : next.birthDateSelfDeclared,
          // An administrator who sets a real chapter or a birth date answers the first sign-in question.
          needsChapter:
            fields.includes('chapterId') && chapterKindOf(next.chapterId) === 'chapter'
              ? false
              : next.needsChapter,
          needsBirthDateConfirm: touchedBirthDate ? false : next.needsBirthDateConfirm,
          updatedAt: clock.nowIso(),
        };
        db.transaction(() => {
          db.upsert('personRecords', saved);
          appendAudit(subject, {
            action: 'person.updated',
            entityType: 'person',
            entityId: id,
            chapterId: saved.chapterId,
            summary: auditText('Edited a person record', 'Редактиран запис на човек'),
            metadata: { fields },
          });
        });
        return detailOf(saved);
      }),

    setWave: (ids, wave) =>
      mockCall((): { changed: number } => {
        const subject = requireSubject();
        assertNational(subject, 'person.manage');
        const data = validateInput(waveAssignSchema, { ids, wave });
        if (data.ids.length > WAVE_ASSIGN_MAX)
          throw new ValidationError({}, 'common.errors.validation');
        const targets = [...new Set(data.ids)]
          .map((id) => db.get('personRecords', id))
          .filter((p): p is PersonRecordRow => !!p);
        const nextWave = data.wave === null ? null : (data.wave as 1 | 2 | 3);
        let changed = 0;
        db.transaction(() => {
          for (const person of targets) {
            if (person.rolloutWave === nextWave) continue;
            db.upsert('personRecords', {
              ...person,
              rolloutWave: nextWave,
              waveAssignedBy: nextWave === null ? null : subject.userId,
              updatedAt: clock.nowIso(),
            });
            changed += 1;
          }
          appendAudit(subject, {
            action: 'wave.assigned',
            entityType: 'wave',
            entityId: nextWave === null ? 'none' : String(nextWave),
            chapterId: null,
            summary: auditText('Assigned people to a wave', 'Хора, зададени към вълна'),
            metadata: { wave: nextWave, count: changed },
          });
        });
        return { changed };
      }),

    listEnrichment: (query: PageQuery) =>
      mockCall((): Paginated<EnrichmentView> => {
        const subject = requireSubject();
        assertNational(subject, 'person.restricted.read');
        const items = db
          .list('memberEnrichment')
          .map((row): EnrichmentView | null => {
            const member = db.get('members', row.userId);
            if (!member) return null;
            const { id: _id, updatedAt: _updatedAt, ...answers } = row;
            const linked = db.find('personRecords', (p) => p.claimedUserId === row.userId)[0];
            return {
              ...answers,
              ...(linked ? { personId: linked.id } : {}),
              displayName: member.displayName,
              chapterId: member.chapterId,
            };
          })
          .filter((row): row is EnrichmentView => !!row)
          .sort((a, b) => a.displayName.en.localeCompare(b.displayName.en, 'en'));
        const page = paginate(items, query.page, query.pageSize ?? DEFAULT_PAGE_SIZE);
        appendAudit(subject, {
          action: 'enrichment.viewed',
          entityType: 'person',
          entityId: 'enrichment',
          chapterId: null,
          summary: auditText('Viewed enrichment answers', 'Прегледани отговори за обогатяване'),
          metadata: { count: page.items.length },
        });
        return page;
      }),

    listChapter: (chapterId, query) =>
      mockCall((): Paginated<ChapterPerson> => {
        const subject = requireSubject();
        if (!can(subject, 'person.chapter.read', { chapterId })) {
          throw new ForbiddenError('permission_denied', 'person.chapter.read');
        }
        const now = clock.now();
        const items = db
          .find('personRecords', (p) => p.chapterId === chapterId)
          .map((person): ChapterPerson => {
            const summary = summaryOf(person, now);
            const contact = contactOf(person);
            const notSignedUp =
              summary.claimState === 'unclaimed' ||
              summary.claimState === 'invited' ||
              summary.claimState === 'lost';
            return {
              id: person.id,
              demId: person.demId,
              displayName: summary.displayName,
              memberType: summary.memberType,
              claimState: summary.claimState,
              phone: notSignedUp ? contact.phone : null,
              hasEmail: summary.hasEmail,
            };
          })
          .sort((a, b) => a.displayName.en.localeCompare(b.displayName.en, 'en'));
        const page = paginate(items, query.page, Math.min(200, query.pageSize ?? 50));
        appendAudit(subject, {
          action: 'person.chapter_listed',
          entityType: 'chapter',
          entityId: chapterId,
          chapterId,
          summary: auditText('Listed the people of a chapter', 'Изброени хората на обител'),
          metadata: { count: page.items.length },
        });
        return page;
      }),
  };
}
