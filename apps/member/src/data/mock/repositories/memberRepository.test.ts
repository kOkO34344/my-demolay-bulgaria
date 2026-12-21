import { describe, expect, it } from 'vitest';

import { DIRECTORY_ENTRY_FIELDS } from '@/domain/rules/directory';
import { ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import type { OwnProfileUpdate } from '@/domain';

import { SEED_IDS } from '../seed';
import { auditEntries, notificationsOf, signInAs } from '../testing';

import { createMockMemberRepository } from './memberRepository';

const members = createMockMemberRepository();
const M = SEED_IDS.members;
const CONTACT_KEYS = ['email', 'phone', 'birthDate', 'address', 'private'];

function expectNoContactData(value: unknown): void {
  const json = JSON.stringify(value);
  for (const key of CONTACT_KEYS) expect(json).not.toContain(`"${key}"`);
  expect(json).not.toContain('@example.org');
  expect(json).not.toContain('+359');
}

describe('member repository — privacy-first directory', () => {
  it('ordinary members only get DirectoryEntry projections', async () => {
    signInAs('active_member');
    const entries = await members.directory('ch-1');
    expect(entries.length).toBeGreaterThan(8);
    for (const entry of entries) {
      expect(Object.keys(entry).sort()).toEqual([...DIRECTORY_ENTRY_FIELDS].sort());
    }
    expectNoContactData(entries);
    const ids = entries.map((e) => e.id);
    expect(ids).not.toContain(M.hiddenFromDirectory);
    expect(ids).not.toContain(M.suspended);
    expect(ids).not.toContain(M.pending);
    for (const entry of entries) expect(entry).not.toHaveProperty('canContact');
    expect(entries.find((e) => e.id === 'u-advisor')?.isLeader).toBe(true);
    expect(entries.find((e) => e.id === 'u-s06')?.isLeader).toBe(false);
    expect(entries[0]?.isLeader).toBe(true);
  });

  it('directories of other chapters are out of scope for members', async () => {
    signInAs('active_member');
    await expect(members.directory('ch-2')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(members.directory('ch-404')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('shows no avatar for members without photo consent (decision 12)', async () => {
    const photo = 'https://example.org/avatar.png';
    for (const id of ['u-s08', 'u-s01']) db.update('members', id, { avatarUrl: photo }, 'member');
    signInAs('active_member');
    const entries = await members.directory('ch-1');
    expect(entries.find((e) => e.id === 'u-s08')?.avatarUrl).toBeNull();
    expect(entries.find((e) => e.id === 'u-s01')?.avatarUrl).toBe(photo);
    db.update('members', 'u-t03', { avatarUrl: photo }, 'member');
    signInAs('sysadmin');
    const roster = await members.list({ pageSize: 200 });
    expect(roster.items.find((m) => m.userId === 'u-s08')?.avatarUrl).toBeNull();
    expect(roster.items.find((m) => m.userId === 'u-t03')?.avatarUrl).toBeNull();
    expect(roster.items.find((m) => m.userId === 'u-s01')?.avatarUrl).toBe(photo);
    expect((await members.get('u-s08')).avatarUrl).toBeNull();
  });
});

describe('member repository — staff roster (decision 10)', () => {
  const REFUSED = ['chapter_treasurer', 'national_coordinator', 'active_member', 'parent'] as const;

  it.each(REFUSED)('refuses the roster to %s and hides other members', async (persona) => {
    signInAs(persona);
    await expect(members.list({})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(members.get('u-s10')).rejects.toBeInstanceOf(NotFoundError);
    await expect(members.get('u-p01')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('members can still read their own record', async () => {
    signInAs('active_member');
    expect((await members.getMe()).private.email).toMatch(/@example\.org$/);
    expect((await members.get('u-member')).userId).toBe('u-member');
  });

  it.each(['chapter_secretary', 'chapter_chairman'] as const)(
    '%s lists only their own chapter, without contact data or usernames',
    async (persona) => {
      signInAs(persona);
      const page = await members.list({ pageSize: 100 });
      expect(page.items.every((m) => m.chapterId === 'ch-1')).toBe(true);
      expect(page.total).toBe(19);
      expect(page.total).toBe(db.count('members', (m) => m.chapterId === 'ch-1'));
      expectNoContactData(page.items);
      for (const item of page.items) expect(item).not.toHaveProperty('username');
      expect(
        (await members.list({ chapterId: 'ch-2' })).total,
        'another chapter is out of scope',
      ).toBe(0);
      await expect(members.get('u-p06')).rejects.toBeInstanceOf(NotFoundError);
    },
  );

  it('staff see restricted fields and the username only together', async () => {
    signInAs('chapter_chairman');
    const detail = await members.get('u-s01');
    expect(detail.private?.email).toMatch(/@example\.org$/);
    expect(detail.account.username).toBe(db.require('users', 'u-s01', 'user').username);
    signInAs('active_member');
    const own = await members.get('u-member');
    expect(own.private).not.toBeNull();
  });

  it('administrators list everything; search ignores usernames and emails', async () => {
    signInAs('sysadmin');
    const all = await members.list({ pageSize: 200 });
    expect(all.total).toBe(db.count('members'));
    expect(all.total).toBe(40);
    expect(new Set(all.items.map((m) => m.chapterId)).size).toBe(5);
    expectNoContactData(all.items);
    expect((await members.get('u-p01')).private).not.toBeNull();
    const suspended = await members.list({ status: 'suspended' });
    expect(suspended.items.every((m) => m.status === 'suspended')).toBe(true);
    const secretaries = await members.list({ role: 'ch_sec', chapterId: 'ch-2' });
    expect(secretaries.items.map((m) => m.userId)).toEqual(['u-p03']);
    const parents = await members.list({ memberType: 'parent' });
    expect(parents.items.length).toBeGreaterThan(0);
    expect(parents.items.every((m) => m.memberType === 'parent' && m.roles.length === 0)).toBe(
      true,
    );
    const byName = await members.list({ search: 'Илиев' });
    expect(byName.items.map((m) => m.userId)).toContain('u-s01');
    expect((await members.list({ search: 'example.org' })).total).toBe(0);
    const username = db.require('users', 'u-s01', 'user').username;
    expect((await members.list({ search: username })).total).toBe(0);
    expect((await members.list({ search: 'officer.demo' })).total).toBe(0);
  });
});

describe('member repository — account status', () => {
  it('advisor suspends a chapter member: audit with the reason, generic notification', async () => {
    signInAs('chapter_chairman');
    const detail = await members.setStatus({
      userId: 'u-s07',
      status: 'suspended',
      reason: 'Membership dues unpaid for two terms.',
    });
    expect(detail.account.status).toBe('suspended');
    const entry = auditEntries('member.status_changed', 'u-s07')[0];
    expect(entry).toMatchObject({
      actorId: 'u-advisor',
      chapterId: 'ch-1',
      metadata: { from: 'active', to: 'suspended' },
    });
    expect(JSON.stringify(entry?.summary)).toContain('Membership dues unpaid');
    const note = notificationsOf('u-s07')[0];
    expect(note).toMatchObject({
      category: 'account',
      title: { key: 'messages.notifications.accountSuspended.title' },
    });
    expect(JSON.stringify(note)).not.toContain('Membership dues');
  });

  it('expelling ends role and special assignments and notifies without the reason', async () => {
    signInAs('chapter_chairman');
    expect(
      db.find('specialAssignments', (sa) => sa.userId === 'u-s07' && !sa.revokedAt),
    ).not.toHaveLength(0);
    await members.setStatus({
      userId: 'u-s07',
      status: 'expelled',
      reason: 'Repeated breach of the code of conduct.',
    });
    expect(
      db.find('specialAssignments', (sa) => sa.userId === 'u-s07' && !sa.revokedAt),
    ).toHaveLength(0);
    const detail = await members.get('u-s07');
    expect(detail.roleAssignments).toHaveLength(0);
    expect(detail.account.status).toBe('expelled');
    const note = notificationsOf('u-s07')[0];
    expect(note?.title).toMatchObject({ key: 'messages.notifications.accountExpelled.title' });
    expect(JSON.stringify(note)).not.toContain('code of conduct');
  });

  it('the chairman suspends the secretary, which ends the role', async () => {
    signInAs('chapter_chairman');
    const detail = await members.setStatus({
      userId: 'u-officer',
      status: 'suspended',
      reason: 'Stepping aside during review.',
    });
    expect(detail.roleAssignments).toHaveLength(0);
    expect(auditEntries('member.status_changed', 'u-officer')[0]?.metadata).toMatchObject({
      rolesEnded: ['ch_sec'],
    });
  });

  it('the secretary cannot act on the treasurer or the chairman (rank)', async () => {
    signInAs('chapter_secretary');
    for (const userId of ['u-treasurer', 'u-advisor']) {
      await expect(
        members.setStatus({ userId, status: 'suspended', reason: 'Not allowed' }),
      ).rejects.toMatchObject({ reason: 'role_escalation' });
    }
  });

  it('reactivates the suspended account; a pending account never moves here (A2)', async () => {
    signInAs('chapter_secretary');
    expect(
      (await members.setStatus({ userId: M.suspended, status: 'active', reason: 'Dues paid.' }))
        .account.status,
    ).toBe('active');
    await expect(
      members.setStatus({ userId: M.pending, status: 'active', reason: 'Initiated.' }),
    ).rejects.toMatchObject({ reason: 'invalid_transition' });
    // Not even the administrator activates through a status change: verification does it.
    signInAs('sysadmin');
    await expect(
      members.setStatus({ userId: M.pending, status: 'active', reason: 'Initiated.' }),
    ).rejects.toMatchObject({ reason: 'invalid_transition' });
    expect((await members.get(M.pending)).account.status).toBe('pending');
  });

  it('only system.manage leaves expelled and skips the rank rule (A1)', async () => {
    signInAs('chapter_chairman');
    await members.setStatus({ userId: 'u-s07', status: 'expelled', reason: 'Repeated breach.' });
    await expect(
      members.setStatus({ userId: 'u-s07', status: 'active', reason: 'Second chance.' }),
    ).rejects.toMatchObject({ reason: 'permission_denied' });
    signInAs('sysadmin');
    expect(
      (await members.setStatus({ userId: 'u-s07', status: 'active', reason: 'Second chance.' }))
        .account.status,
    ).toBe('active');
  });

  it('rejects transitions outside the table', async () => {
    signInAs('sysadmin');
    await expect(
      members.setStatus({ userId: M.pending, status: 'suspended', reason: 'Not valid' }),
    ).rejects.toMatchObject({ reason: 'invalid_transition' });
    await expect(
      members.setStatus({ userId: M.pending, status: 'expelled', reason: 'Not valid' }),
    ).rejects.toMatchObject({ reason: 'invalid_transition' });
    await expect(
      members.setStatus({ userId: 'u-s01', status: 'active', reason: 'Already active' }),
    ).rejects.toMatchObject({ reason: 'invalid_transition' });
    await expect(
      members.setStatus({ userId: 'u-s01', status: 'pending' as never, reason: 'Back to pending' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('only national scope reactivates an expelled account', async () => {
    signInAs('sysadmin');
    await members.setStatus({ userId: 'u-s01', status: 'expelled', reason: 'Expelled for test.' });
    signInAs('chapter_chairman');
    await expect(
      members.setStatus({ userId: 'u-s01', status: 'active', reason: 'Let them back in.' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    signInAs('sysadmin');
    expect(
      (await members.setStatus({ userId: 'u-s01', status: 'active', reason: 'Appeal upheld.' }))
        .account.status,
    ).toBe('active');
  });

  it('refuses self-changes, escalation, bad reasons and missing permissions', async () => {
    signInAs('chapter_chairman');
    await expect(
      members.setStatus({ userId: 'u-advisor', status: 'suspended', reason: 'Testing myself' }),
    ).rejects.toMatchObject({ reason: 'self_action' });
    await expect(
      members.setStatus({
        userId: M.multiChapterAdvisor,
        status: 'suspended',
        reason: 'Peer action',
      }),
    ).rejects.toMatchObject({ reason: 'role_escalation' });
    await expect(
      members.setStatus({ userId: 'u-s07', status: 'suspended', reason: 'no' }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      members.setStatus({ userId: 'u-s07', status: 'suspended', reason: 'x'.repeat(301) }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      members.setStatus({ userId: 'u-p06', status: 'active', reason: 'Other chapter' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    signInAs('chapter_treasurer');
    await expect(
      members.setStatus({ userId: 'u-s07', status: 'suspended', reason: 'Not my call' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('member repository — own profile and messages', () => {
  it('members can change only bio, avatar, privacy and language; other keys are rejected (A4)', async () => {
    signInAs('active_member');
    const input = {
      bio: 'Robotics and football.',
      phone: '+359 000 000 999',
      privacy: { allowMessages: false },
      chapterId: 'ch-4',
      importedPosition: null,
    } as OwnProfileUpdate & { phone: string };
    const phoneBefore = (await members.getMe()).private.phone;
    await expect(members.updateOwnProfile(input)).rejects.toBeInstanceOf(ValidationError);
    expect((await members.getMe()).bio).not.toBe('Robotics and football.');
    const me = await members.updateOwnProfile({
      bio: 'Robotics and football.',
      privacy: { allowMessages: false },
    });
    expect(me).toMatchObject({
      bio: 'Robotics and football.',
      chapterId: 'ch-1',
      privacy: { showInDirectory: true, allowMessages: false },
    });
    // The phone is ignored here: it changes only through requestPhoneChange / confirmPhoneChange.
    expect(me.private.phone).toBe(phoneBefore);
    expect(me.private.phone).not.toBe('+359 000 000 999');
    expect(me.importedPosition?.code).toBe('CH_STANDARD_BEARER');
    expect(auditEntries('member.profile_updated', 'u-member')).toHaveLength(1);
    await expect(members.updateOwnProfile({ bio: 'x'.repeat(2000) })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('messaging is disabled for everyone (bug 9)', async () => {
    for (const persona of ['active_member', 'chapter_secretary', 'sysadmin'] as const) {
      signInAs(persona);
      await expect(
        members.sendMessage({ toUserId: 'u-s01', subject: 'Hi', body: 'Hello' }),
      ).rejects.toMatchObject({ reason: 'messaging_disabled' });
      await expect(members.listMyMessages()).resolves.toEqual([]);
    }
    expect(db.count('messages', (m) => m.subject === 'Hi')).toBe(0);
  });

  it('only the recipient may mark a stored message read', async () => {
    signInAs('active_member');
    const someoneElses = db.find('messages', (m) => m.toUserId !== 'u-member')[0];
    await expect(members.markMessageRead(someoneElses?.id ?? 'x')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
