import { describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';

import { auditEntries, signInAs } from '../testing';
import { createMockPersonRepository } from './personRepository';

const people = createMockPersonRepository();
const FIRST_PAGE = { page: 1, pageSize: 100 };
const idOf = (demId: string) => db.list('personRecords').find((p) => p.demId === demId)!.id;
const auditText = (action: Parameters<typeof auditEntries>[0]) =>
  JSON.stringify(auditEntries(action).map((e) => e.metadata));

describe('mock person repository', () => {
  it('is only for national people holders', async () => {
    for (const persona of ['active_member', 'chapter_chairman'] as const) {
      signInAs(persona);
      expect(await people.list(FIRST_PAGE).catch((e: unknown) => e)).toBeInstanceOf(ForbiddenError);
    }
    signInAs('sysadmin');
    expect((await people.list(FIRST_PAGE)).total).toBeGreaterThan(20);
  });

  it('lists the effective type, claim state and flags, with no contact or restricted field', async () => {
    signInAs('sysadmin');
    const page = await people.list(FIRST_PAGE);
    const json = JSON.stringify(page.items);
    expect(json).not.toMatch(/@example\.test|\+359 000|beliefAnswer|birthDate"/);
    const states = new Set(page.items.map((p) => p.claimState));
    for (const state of ['unclaimed', 'invited', 'claimed', 'minor_waiting', 'lost']) {
      expect(states.has(state as never), state).toBe(true);
    }
    expect(page.items.some((p) => p.isMinor && p.ageBand === '12_17')).toBe(true);
  });

  it('filters by search, wave, claim state and "no email"', async () => {
    signInAs('sysadmin');
    expect((await people.list({ ...FIRST_PAGE, search: '990001' })).items).toHaveLength(1);
    const wave1 = await people.list({ ...FIRST_PAGE, wave: 1 });
    expect(wave1.items.every((p) => p.wave === 1)).toBe(true);
    const lost = await people.list({ ...FIRST_PAGE, claimState: 'lost' });
    expect(lost.items.length).toBeGreaterThanOrEqual(1);
    expect(lost.items.every((p) => p.claimState === 'lost')).toBe(true);
    const noEmail = await people.list({ ...FIRST_PAGE, noEmail: true });
    expect(noEmail.items.length).toBeGreaterThanOrEqual(1);
    expect(noEmail.items.every((p) => !p.hasEmail)).toBe(true);
  });

  it('refuses an invalid query before reading', async () => {
    signInAs('sysadmin');
    expect(await people.list({ pageSize: 500 }).catch((e: unknown) => e)).toBeInstanceOf(
      ValidationError,
    );
  });

  it('gives the contact record on get and audits it without personal data', async () => {
    signInAs('sysadmin');
    const detail = await people.get(idOf('990001'));
    expect(detail.demId).toBe('990001');
    expect(detail.email).toMatch(/@example\.test$/);
    expect(auditEntries('person.viewed', detail.id)).toHaveLength(1);
    expect(auditText('person.viewed')).not.toMatch(/@|990001|Asen|Popov/);
    expect(await people.get('missing').catch((e: unknown) => e)).toBeInstanceOf(NotFoundError);
  });

  it('keeps the restricted record behind its own permission and audits each read', async () => {
    const withRecord = db.list('personRestricted').find((r) => r.beliefAnswer)!;
    signInAs('sysadmin');
    const restricted = await people.getRestricted(withRecord.id);
    expect(restricted.beliefAnswer).toBeTruthy();
    expect(auditEntries('person.restricted_viewed', withRecord.id).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(auditText('person.restricted_viewed')).not.toContain(restricted.beliefAnswer ?? '§');
    signInAs('chapter_chairman');
    // Someone who cannot read people at all learns nothing, not even that the id exists.
    expect(await people.getRestricted(withRecord.id).catch((e: unknown) => e)).toBeInstanceOf(
      NotFoundError,
    );
  });

  it('updates a record, audits field names only, and refuses a member', async () => {
    signInAs('sysadmin');
    const id = idOf('990009');
    const updated = await people.update(id, { diStatus: 'Active (example)' });
    expect(updated.diStatus).toBe('Active (example)');
    const [entry] = auditEntries('person.updated', id);
    expect(JSON.stringify(entry?.metadata)).toContain('diStatus');
    expect(JSON.stringify(entry?.metadata)).not.toContain('Active (example)');
    signInAs('active_member');
    expect(await people.update(id, { diStatus: 'x' }).catch((e: unknown) => e)).toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('assigns a wave to up to 200 people, with a counts-only audit row', async () => {
    signInAs('sysadmin');
    const ids = [idOf('990009'), idOf('990011')];
    const result = await people.setWave(ids, 1);
    expect(result.changed).toBe(2);
    expect((await people.setWave(ids, 1)).changed).toBe(0);
    expect(auditEntries('wave.assigned').length).toBeGreaterThanOrEqual(1);
    expect(auditText('wave.assigned')).not.toMatch(/pr-0|990009/);
    expect(await people.setWave([], 1).catch((e: unknown) => e)).toBeInstanceOf(ValidationError);
    signInAs('chapter_chairman');
    expect(await people.setWave(ids, 2).catch((e: unknown) => e)).toBeInstanceOf(ForbiddenError);
  });

  it('lists enrichment answers for restricted readers only, audited by count', async () => {
    signInAs('sysadmin');
    const page = await people.listEnrichment({ page: 1, pageSize: 20 });
    expect(page.total).toBeGreaterThanOrEqual(1);
    expect(auditEntries('enrichment.viewed')).toHaveLength(1);
    expect(auditText('enrichment.viewed')).not.toMatch(/interests|@/i);
    signInAs('chapter_chairman');
    expect(
      await people.listEnrichment({ page: 1, pageSize: 20 }).catch((e: unknown) => e),
    ).toBeInstanceOf(ForbiddenError);
  });

  it('lets chapter leaders list their own chapter only, with a phone for unclaimed people only', async () => {
    signInAs('chapter_chairman');
    const own = await people.listChapter('ch-1', { page: 1, pageSize: 50 });
    expect(own.total).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(own.items)).not.toMatch(/@|birthDate|address/i);
    for (const person of own.items) {
      if (person.claimState === 'claimed') expect(person.phone ?? null).toBeNull();
    }
    expect(auditEntries('person.chapter_listed')).toHaveLength(1);
    expect(
      await people.listChapter('ch-2', { page: 1, pageSize: 50 }).catch((e: unknown) => e),
    ).toBeInstanceOf(ForbiddenError);
  });

  it('refuses a non-advisor at large and lets an advisor be there', async () => {
    signInAs('sysadmin');
    const active = db
      .list('personRecords')
      .find((p) => p.memberType === 'active' && !p.claimedUserId)!;
    const refused = await people
      .update(active.id, { chapterId: 'ch-national-at-large' })
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ValidationError);
    expect(db.require('personRecords', active.id, 'p').chapterId).toBe(active.chapterId);
    const advisor = db
      .list('personRecords')
      .find((p) => p.memberType === 'advisor' && !p.claimedUserId)!;
    const moved = await people.update(advisor.id, { chapterId: 'ch-national-at-large' });
    expect(moved.chapterKind).toBe('at_large');
    // changing the class of someone already at large is refused too
    const atLarge = db
      .list('personRecords')
      .find((p) => p.chapterId === 'ch-national-at-large' && p.memberType === 'advisor')!;
    expect(
      await people.update(atLarge.id, { memberType: 'active' }).catch((e: unknown) => e),
    ).toBeInstanceOf(ValidationError);
  });

  it('shows the open first sign-in questions and clears them when an administrator answers them', async () => {
    signInAs('sysadmin');
    const target = db
      .list('personRecords')
      .find((p) => !p.claimedUserId && p.memberType !== 'advisor')!;
    db.upsert('personRecords', {
      ...target,
      chapterId: 'ch-national-staff',
      needsChapter: true,
      needsBirthDateConfirm: true,
    });
    expect((await people.get(target.id)).confirmFields).toEqual(['chapter', 'birthDate']);
    const afterChapter = await people.update(target.id, { chapterId: 'ch-1' });
    expect(afterChapter.confirmFields).toEqual(['birthDate']);
    const afterDate = await people.update(target.id, { birthDate: '2005-05-05' });
    expect(afterDate.confirmFields).toEqual([]);
  });

  it('gives the person id of the claimed account in the enrichment list', async () => {
    signInAs('sysadmin');
    const page = await people.listEnrichment({ page: 1, pageSize: 100 });
    const linked = page.items.filter((row) => row.personId);
    expect(linked.length).toBeGreaterThan(0);
    for (const row of linked) {
      expect(db.require('personRecords', row.personId!, 'p').claimedUserId).toBe(row.userId);
    }
  });
});
