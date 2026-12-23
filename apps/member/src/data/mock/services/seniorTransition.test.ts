import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { toSofiaDateKey } from '@/i18n/format';
import { clock } from '@/lib/clock';

import { advanceSeniorTransition, auditEntries, signInAs } from '../testing';
import { runSeniorTransition } from './seniorTransition';

const iso = (daysFromNow: number) => new Date(clock.now().getTime() + daysFromNow * 86_400_000);

/** A date key `years` before the Sofia calendar day `daysFromNow` days away (Sofia, not UTC). */
function sofiaDateYearsBefore(years: number, daysFromNow: number): string {
  const [y, m, d] = toSofiaDateKey(iso(daysFromNow)).split('-');
  return `${Number(y) - years}-${m}-${d}`;
}

function memberAged21Tomorrow() {
  const member = db.require('members', 'u-member', 'member');
  const born = sofiaDateYearsBefore(21, 1);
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
    runSeniorTransition(clock.now());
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
    const born = sofiaDateYearsBefore(21, 0).replace(/-\d\d-\d\d$/, '-01-01');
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
