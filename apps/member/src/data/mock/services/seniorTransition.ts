import { appendAudit, db } from '@/data/store';
import { isDueForSeniorTransition } from '@/domain/rules/members';
import { effectiveMemberType } from '@/domain/rules/people';
import { toSofiaDateKey } from '@/i18n/format';

import { auditText } from './people';
import { queueMail } from './outbox';

export interface SeniorTransitionResult {
  promotedMembers: number;
  promotedPeople: number;
}

/**
 * The scheduled job of R2 (the mock runs it at start-up in demo mode and from the test hook
 * `advanceSeniorTransition`): on the Europe/Sofia date, every active member aged 21 or more, and
 * every unclaimed person record with a birth date (or a passed majority date) of an active
 * member, becomes a senior. It changes `memberType` and nothing else: **role assignments, status,
 * chapter and consents are never touched** (an officer keeps his office until his term ends).
 * Idempotent. One `member.promoted_senior` audit row per promoted member with a null actor, and one
 * congratulation email per promoted member with an account (never twice, none for a record).
 */
export function runSeniorTransition(now: Date): SeniorTransitionResult {
  const today = toSofiaDateKey(now);
  const result: SeniorTransitionResult = { promotedMembers: 0, promotedPeople: 0 };
  db.transaction(() => {
    for (const member of db.list('members')) {
      if (
        !isDueForSeniorTransition(
          { memberType: member.memberType, birthDate: member.private.birthDate },
          now,
        )
      ) {
        continue;
      }
      db.upsert('members', { ...member, memberType: 'senior', seniorSince: today });
      result.promotedMembers += 1;
      appendAudit(null, {
        action: 'member.promoted_senior',
        actorId: null,
        scope: 'system',
        entityType: 'member',
        entityId: member.userId,
        chapterId: member.chapterId,
        summary: auditText('Moved to senior at 21', 'Преминал към старши на 21 години'),
        metadata: {},
      });
      queueMail({
        userId: member.userId,
        key: 'seniorCongrats',
        language: member.language ?? 'both',
        params: { firstName: member.firstName.en },
      });
    }
    for (const person of db.list('personRecords')) {
      if (person.claimedUserId || person.memberType !== 'active') continue;
      const next = effectiveMemberType(person.memberType, person.birthDate, now, person.majorityOn);
      if (next === person.memberType) continue;
      db.upsert('personRecords', { ...person, memberType: next, updatedAt: now.toISOString() });
      result.promotedPeople += 1;
    }
  });
  return result;
}
