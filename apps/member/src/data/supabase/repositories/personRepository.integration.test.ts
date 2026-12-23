/// <reference types="node" />
/**
 * M2d.9 integration test: the people registry against the local full stack
 * (`npm run test:integration -- personRepository`). Fictional people only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import { personaTable } from '@/test/stack/env';

import { disposeAll, runId, seedPeople, signIn } from '../testing/peopleStack';

const RUN = runId();
const SURNAME = `Zlatanov${RUN}`;
const OTHER = `Zlatareva${RUN}`;
let admin: Repositories;
let ids: string[] = [];

beforeAll(async () => {
  // The contract check logs a mismatch with console.error: a drifting answer fails the test.
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    throw new Error(`console.error: ${JSON.stringify(args)}`);
  });
  admin = await signIn('u-admin');
  ids = await seedPeople([
    { firstNameEn: 'Asen', firstNameBg: 'Асен', lastNameEn: SURNAME, demId: `ZZ-${RUN}-1` },
    { firstNameEn: 'Boyan', lastNameEn: OTHER, email: null, memberType: 'advisor' },
  ]);
});
afterAll(() => disposeAll());

describe('list and get', () => {
  it('lists by search with the claim state, and shows no contact data or birth date', async () => {
    const page = await admin.people.list({ search: SURNAME });
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      id: ids[0],
      claimState: 'unclaimed',
      hasEmail: true,
      hasBirthDate: true,
      wave: null,
    });
    for (const key of ['email', 'phone', 'birthDate'])
      expect(page.items[0]).not.toHaveProperty(key);
  });

  it('filters: a member type, a wave number and the "no email" view', async () => {
    const advisors = await admin.people.list({ search: OTHER, memberType: 'advisor' });
    expect(advisors.items.map((row) => row.id)).toEqual([ids[1]]);
    const none = await admin.people.list({ search: RUN, wave: 'none' });
    expect(none.total).toBe(2);
    const noEmail = await admin.people.list({ search: RUN, noEmail: true });
    expect(noEmail.items.map((row) => row.id)).toEqual([ids[1]]);
    const sorted = await admin.people.list({ search: RUN, sort: 'wave' });
    expect(sorted.total).toBe(2);
  });

  it('opens the core record with contacts, and audits the view', async () => {
    const person = await admin.people.get(ids[0] ?? '');
    expect(person).toMatchObject({
      firstName: { en: 'Asen' },
      email: `m2d9-${SURNAME}@example.org`.toLowerCase(),
      birthDate: '2007-05-05',
      chapterKind: 'chapter',
    });
    const views = await admin.audit.list({ action: 'person.viewed', pageSize: 5 });
    expect(views.total).toBeGreaterThan(0);
  });

  it('refuses a chapter officer: person.read is national', async () => {
    const officer = await signIn('u-officer');
    await expect(officer.people.list({})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(officer.people.get(ids[0] ?? '')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('restricted data', () => {
  it('is read by the sysadmin with an audit row, refused to others', async () => {
    const restricted = await admin.people.getRestricted(ids[0] ?? '');
    expect(restricted.personId).toBe(ids[0]);
    expect(restricted.ledgerImport).toBeNull();
    const audit = await admin.audit.list({ action: 'person.restricted_viewed', pageSize: 5 });
    expect(audit.total).toBeGreaterThan(0);
    const national = await signIn('u-national-officer');
    // SQL hides the record from a caller without person.restricted.read.
    await expect(national.people.getRestricted(ids[0] ?? '')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('update and waves', () => {
  it('updates the contact of an unclaimed person, audited with field names only', async () => {
    const updated = await idempotent(() =>
      admin.people.update(ids[1] ?? '', { email: `boyan.${RUN}@example.org`, city: 'Plovdiv' }),
    );
    expect(updated).toMatchObject({ email: `boyan.${RUN}@example.org`, city: 'Plovdiv' });
    const entries = await admin.audit.list({ action: 'person.updated', pageSize: 5 });
    const mine = entries.items.find((entry) => entry.entityId === ids[1]);
    expect(JSON.stringify(mine)).toContain('email');
    expect(JSON.stringify(mine)).not.toContain(`boyan.${RUN}`);
  });

  it('refuses an invalid email as a validation error', async () => {
    await expect(
      idempotent(() => admin.people.update(ids[1] ?? '', { email: 'not-an-address' })),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('sets and clears a wave; a repeated request id changes and audits nothing twice', async () => {
    const set = await idempotent(() => admin.people.setWave(ids, 3));
    expect(set).toEqual({ changed: 2 });
    expect((await admin.people.list({ search: RUN, wave: 3 })).total).toBe(2);
    const before = (await admin.audit.list({ action: 'wave.assigned', pageSize: 100 })).total;
    await idempotent(() => admin.people.setWave(ids, null));
    const after = (await admin.audit.list({ action: 'wave.assigned', pageSize: 100 })).total;
    expect(after).toBe(before + 1);
    expect((await admin.people.list({ search: RUN, wave: 'none' })).total).toBe(2);
  });

  it('answers not found for an unknown person', async () => {
    await expect(
      idempotent(() => admin.people.setWave([personaTable()['u-admin']?.id ?? ''], 2)),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('enrichment and chapter lists', () => {
  it('lists the answers to the sysadmin, counts only in the audit row, and refuses the rest', async () => {
    const member = await signIn('u-member');
    await member.claims.submitEnrichment({
      interestsText: 'I like building things with my hands and learning how they work. '.repeat(1),
      studyWorkField: null,
      skillsToDevelop: null,
      preferredEventType: null,
      socialMedia: [{ network: 'x', handle: `@fictional${RUN}` }],
    });
    const page = await admin.people.listEnrichment({ page: 1, pageSize: 50 });
    const row = page.items.find((item) => item.userId === personaTable()['u-member']?.id);
    expect(row?.socialMedia[0]?.handle).toBe(`@fictional${RUN}`);
    expect(row).toBeDefined();
    // The id comes from the claimed account, never from the name; an unclaimed answer carries none.
    if (row?.personId !== undefined) expect(row.personId).toMatch(/^[0-9a-f-]{36}$/);
    const audit = await admin.audit.list({ action: 'enrichment.viewed', pageSize: 5 });
    expect(JSON.stringify(audit.items[0])).not.toContain('fictional');
    await expect(member.people.listEnrichment({})).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('lets a chairman list their chapter and no other', async () => {
    const chairman = await signIn('u-advisor');
    const chapterId = 'c0a00000-0000-4000-8000-000000000001';
    const list = await chairman.people.listChapter(chapterId, { pageSize: 200 });
    expect(list.items.some((item) => item.id === ids[0])).toBe(true);
    for (const item of list.items) {
      expect(item).not.toHaveProperty('birthDate');
      expect(item).not.toHaveProperty('email');
    }
    await expect(
      chairman.people.listChapter('c0a00000-0000-4000-8000-000000000002', {}),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
