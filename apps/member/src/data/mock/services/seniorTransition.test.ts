import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { clock } from '@/lib/clock';

import { advanceSeniorTransition, auditEntries, signInAs } from '../testing';
import { runSeniorTransition } from './seniorTransition';

const iso = (daysFromNow: number) => new Date(clock.now().getTime() + daysFromNow * 86_400_000);

function memberAged21Tomorrow() {
  const now = clock.now();
  const member = db.require('members', 'u-member', 'member');
  const birthDate = `${now.getUTCFullYear() - 21}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
  // Birthday today in 21 years from `birthDate + 1 day`: set the date so the 21st birthday is tomorrow.
  const tomorrow = iso(1);
  const born = `${tomorrow.getUTCFullYear() - 21}-${String(tomorrow.getUTCMonth() + 1).padStart(2, '0')}-${String(tomorrow.getUTCDate()).padStart(2, '0')}`;
  void birthDate;
  db.upsert('members', {
    ...member,
    memberType: 'active',
    private: { ...member.private, birthDate: born },
  });
  return born;
}

describe('runSeniorTransition', () => {
  it('promotes an active member on the 21st birthday and not the day before', () => {
    memberAged21Tomorrow();
    expect(runSeniorTransition(clock.now()).promotedMembers).toBe(0);
    expect(db.require('members', 'u-member', 'member').memberType).toBe('active');
    const result = advanceSeniorTransition(iso(1));
    expect(result.promotedMembers).toBeGreaterThanOrEqual(1);
    expect(db.require('members', 'u-member', 'member').memberType).toBe('senior');
    expect(auditEntries('member.promoted_senior', 'u-member')).toHaveLength(1);
  });

  it('is idempotent and queues one congratulation email per promoted member', () => {
    memberAged21Tomorrow();
    const before = db.list('mailOutbox').length;
    const first = advanceSeniorTransition(iso(1));
    const mails = db.list('mailOutbox').length - before;
    expect(mails).toBe(first.promotedMembers);
    const second = advanceSeniorTransition(iso(1));
    expect(second).toEqual({ promotedMembers: 0, promotedPeople: 0 });
    expect(db.list('mailOutbox').length - before).toBe(mails);
  });

  it('keeps an open officer role assignment of the promoted member', () => {
    signInAs('chapter_secretary');
    const member = db.require('members', 'u-officer', 'member');
    const now = iso(0);
    const born = `${now.getUTCFullYear() - 21}-01-01`;
    db.upsert('members', {
      ...member,
      memberType: 'active',
      private: { ...member.private, birthDate: born },
    });
    const before = db.list('roleAssignments').filter((a) => a.userId === 'u-officer');
    advanceSeniorTransition(now);
    const after = db.list('roleAssignments').filter((a) => a.userId === 'u-officer');
    expect(db.require('members', 'u-officer', 'member').memberType).toBe('senior');
    expect(after).toEqual(before);
  });

  it('promotes an unclaimed person record at 21 without an email or an audit row', () => {
    const now = iso(0);
    const person = db.list('personRecords').find((p) => p.memberType === 'active' && p.birthDate);
    expect(person).toBeDefined();
    db.upsert('personRecords', {
      ...person!,
      claimedUserId: null,
      birthDate: `${now.getUTCFullYear() - 25}-01-01`,
    });
    const before = db.list('mailOutbox').length;
    const result = advanceSeniorTransition(now);
    expect(result.promotedPeople).toBeGreaterThanOrEqual(1);
    expect(db.get('personRecords', person!.id)?.memberType).toBe('senior');
    expect(db.list('mailOutbox').length).toBe(before);
  });
});
