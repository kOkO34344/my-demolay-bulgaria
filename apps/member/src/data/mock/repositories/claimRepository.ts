import { z } from 'zod';

import { ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import type { ClaimRepository } from '@/data/repositories';
import {
  appendAudit,
  db,
  mockCall,
  requireSubject,
  type MemberRecord,
  type PersonRecordRow,
} from '@/data/store';
import type { ID, ISODate } from '@/domain';
import { ageOn, meetsMinimumAge } from '@/domain/rules/members';
import { isMinor } from '@/domain/rules/people';
import { DB_LIMITS } from '@/domain/limits';
import { isoDateSchema } from '@/domain/schemas/common';
import { claimConfirmSchema, enrichmentInputSchema } from '@/domain/schemas/people';
import {
  CLAIM_STEPS,
  type ChapterOption,
  type ClaimStep,
  type EnrichmentAnswers,
  type MyPersonRecord,
} from '@/domain/types/people';
import { phoneVerificationOn } from '@/lib/phoneVerification';
import { clock } from '@/lib/clock';

import { validateInput } from '../helpers';
import { inviteParent, joinAddress } from '../services/claims';
import { auditText, myRecordOf, personOfUser } from '../services/people';

/**
 * The signed-in member's own person record — emulated `claim_mine`, `claim_confirm`,
 * `claim_set_step`, `enrichment_mine`, `enrichment_submit` and `enrichment_skip`. Own record only;
 * never restricted data; no audit row for self-service enrichment.
 */

function ownPerson(userId: ID): PersonRecordRow {
  const person = personOfUser(userId);
  if (!person) throw new NotFoundError('person', userId);
  return person;
}

function enrichmentOf(userId: ID): EnrichmentAnswers | null {
  const row = db.get('memberEnrichment', userId);
  if (!row) return null;
  const { id: _id, userId: _userId, updatedAt: _updatedAt, ...answers } = row;
  return answers;
}

const EMPTY_ANSWERS: EnrichmentAnswers = {
  interestsText: null,
  studyWorkField: null,
  skillsToDevelop: null,
  preferredEventType: null,
  socialMedia: [],
  completedAt: null,
  skippedAt: null,
};

/** A birth date typed after the claim: refused when one is on file, checked against the minimum age. */
function suppliedBirthDate(
  person: PersonRecordRow,
  member: MemberRecord,
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const onFile = member.private.birthDate;
  if (onFile) {
    if (onFile !== value) throw new ConflictError('peopleDb.errors.birthDateOnFile');
    return null;
  }
  if (!meetsMinimumAge(value, clock.now())) {
    throw new ValidationError({ birthDate: 'signup.errors.tooYoung' });
  }
  if ((ageOn(value, clock.now()) ?? 0) > 110)
    throw new ValidationError({ birthDate: 'validation.invalidDate' });
  void person;
  return value;
}

export function createMockClaimRepository(): ClaimRepository {
  return {
    mine: () =>
      mockCall((): MyPersonRecord | null => {
        const subject = requireSubject();
        const person = personOfUser(subject.userId);
        return person ? myRecordOf(person) : null;
      }),

    confirm: (input) =>
      mockCall((): MyPersonRecord => {
        const subject = requireSubject();
        const person = ownPerson(subject.userId);
        const member = db.require('members', subject.userId, 'member');
        const data = validateInput(claimConfirmSchema, input);
        const birthDate = suppliedBirthDate(person, member, data.birthDate);
        const becomesMinor = !!birthDate && isMinor(birthDate, clock.now());
        const parentEmail = (data.parentEmail ?? '').trim().toLowerCase();
        if (becomesMinor) {
          if (parentEmail === '') {
            throw new ValidationError({ parentEmail: 'peopleDb.errors.parentEmailRequired' });
          }
          if (!z.email().safeParse(parentEmail).success) {
            throw new ValidationError({ parentEmail: 'validation.invalidEmail' });
          }
          if (parentEmail === member.private.email.toLowerCase()) {
            throw new ValidationError({ parentEmail: 'peopleDb.errors.parentEmailSame' });
          }
        }

        const now = clock.nowIso();
        db.transaction(() => {
          const nextPerson: PersonRecordRow = {
            ...person,
            corrections: data.corrections === undefined ? person.corrections : data.corrections,
            city: person.city ?? data.city ?? null,
            postalCode: person.postalCode ?? data.postalCode ?? null,
            country: person.country ?? data.country ?? null,
            addressLine: person.addressLine ?? data.addressLine ?? null,
            birthDate: birthDate ?? person.birthDate,
            birthDateSelfDeclared: birthDate ? true : person.birthDateSelfDeclared,
            updatedAt: now,
          };
          db.upsert('personRecords', nextPerson);
          db.upsert('members', {
            ...member,
            private: {
              ...member.private,
              birthDate: birthDate ?? member.private.birthDate,
              phone: member.private.phone ?? data.phone ?? null,
              address: member.private.address ?? joinAddress(nextPerson),
            },
          });
          if (birthDate) {
            appendAudit(subject, {
              action: 'person.birth_date_supplied',
              entityType: 'person',
              entityId: person.id,
              chapterId: person.chapterId,
              scope: 'self',
              summary: auditText('Supplied a date of birth', 'Въведена дата на раждане'),
            });
          }
          if (becomesMinor && !db.get('signupRequests', member.userId)) {
            // Back to the minor path: pending until an administrator checks the child and the parent.
            db.update('users', member.userId, { status: 'pending' }, 'user');
            db.upsert('signupRequests', {
              id: member.userId,
              userId: member.userId,
              submittedAt: now,
              emailVerifiedAt: now,
              phoneVerifiedAt: phoneVerificationOn() ? now : null,
              claimedDemId: person.demId,
              childDemId: null,
              invitedBy: null,
              parentEmail,
            });
            inviteParent(member, parentEmail, person.demId);
          }
        });
        return myRecordOf(db.require('personRecords', person.id, 'person'));
      }),

    setStep: (step: ClaimStep) =>
      mockCall((): void => {
        const subject = requireSubject();
        const person = ownPerson(subject.userId);
        if (!CLAIM_STEPS.includes(step))
          throw new ValidationError({ step: 'validation.selectOption' });
        db.upsert('personRecords', { ...person, claimStep: step });
      }),

    enrichment: () =>
      mockCall((): EnrichmentAnswers | null => enrichmentOf(requireSubject().userId)),

    submitEnrichment: (input) =>
      mockCall((): EnrichmentAnswers => {
        const subject = requireSubject();
        const data = validateInput(enrichmentInputSchema, input);
        const now = clock.nowIso();
        db.upsert('memberEnrichment', {
          id: subject.userId,
          userId: subject.userId,
          ...data,
          completedAt: now,
          skippedAt: null,
          updatedAt: now,
        });
        return enrichmentOf(subject.userId) ?? EMPTY_ANSWERS;
      }),

    chapterOptions: () =>
      mockCall((): ChapterOption[] => {
        const person = ownPerson(requireSubject().userId);
        if (!person.needsChapter) return [];
        return db
          .find('chapters', (c) => (c.kind ?? 'chapter') === 'chapter' && c.status === 'active')
          .map((c) => ({ id: c.id, name: c.name }))
          .sort((a, b) => a.name.en.localeCompare(b.name.en, 'en'));
      }),

    pickChapter: (chapterId: ID) =>
      mockCall((): MyPersonRecord => {
        const subject = requireSubject();
        const person = ownPerson(subject.userId);
        if (!person.needsChapter) throw new ConflictError('peopleDb.errors.nothingToConfirm');
        const chapter = db.get('chapters', chapterId);
        if (!chapter || (chapter.kind ?? 'chapter') !== 'chapter' || chapter.status !== 'active') {
          throw new ValidationError({ chapterId: 'validation.selectOption' });
        }
        const member = db.require('members', subject.userId, 'member');
        db.transaction(() => {
          db.upsert('personRecords', {
            ...person,
            chapterId,
            chapterCode: null,
            needsChapter: false,
            updatedAt: clock.nowIso(),
          });
          db.upsert('members', { ...member, chapterId });
          appendAudit(subject, {
            action: 'person.chapter_picked',
            entityType: 'member',
            entityId: subject.userId,
            chapterId,
            scope: 'self',
            summary: auditText(
              'Picked a chapter at first sign-in',
              'Избрана обител при първо влизане',
            ),
            metadata: { chapterId },
          });
        });
        return myRecordOf(db.require('personRecords', person.id, 'person'));
      }),

    confirmBirthDate: (birthDate: ISODate) =>
      mockCall((): MyPersonRecord => {
        const subject = requireSubject();
        const person = ownPerson(subject.userId);
        if (!person.needsBirthDateConfirm) {
          throw new ConflictError('peopleDb.errors.nothingToConfirm');
        }
        const parsed = isoDateSchema.safeParse(birthDate);
        if (!parsed.success) throw new ValidationError({ birthDate: 'validation.invalidDate' });
        const member = db.require('members', subject.userId, 'member');
        const age = ageOn(birthDate, clock.now()) ?? -1;
        if (age < DB_LIMITS.MIN_AGE || age > 110) {
          throw new ValidationError({ birthDate: 'signup.errors.tooYoung' });
        }
        const wasAdult = !isMinor(member.private.birthDate, clock.now());
        if (isMinor(birthDate, clock.now()) && wasAdult) {
          throw new ConflictError('peopleDb.errors.birthDateNeedsAdmin');
        }
        const changed = member.private.birthDate !== birthDate;
        db.transaction(() => {
          db.upsert('personRecords', {
            ...person,
            birthDate,
            birthDateSelfDeclared: true,
            needsBirthDateConfirm: false,
            updatedAt: clock.nowIso(),
          });
          db.upsert('members', { ...member, private: { ...member.private, birthDate } });
          appendAudit(subject, {
            action: 'person.birth_date_confirmed',
            entityType: 'member',
            entityId: subject.userId,
            chapterId: member.chapterId,
            scope: 'self',
            summary: auditText(
              'Confirmed a date of birth at first sign-in',
              'Потвърдена дата на раждане при първо влизане',
            ),
            metadata: { changed },
          });
        });
        return myRecordOf(db.require('personRecords', person.id, 'person'));
      }),

    skipEnrichment: () =>
      mockCall((): void => {
        const subject = requireSubject();
        const current = db.get('memberEnrichment', subject.userId);
        if (current?.completedAt) return;
        const now = clock.nowIso();
        db.upsert('memberEnrichment', {
          ...EMPTY_ANSWERS,
          ...current,
          id: subject.userId,
          userId: subject.userId,
          skippedAt: now,
          updatedAt: now,
        });
      }),
  };
}
