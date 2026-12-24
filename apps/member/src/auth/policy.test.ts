import { describe, expect, it } from 'vitest';

import type {
  AccountStatus,
  Announcement,
  AnnouncementStatus,
  DemoPersonaId,
  Event,
  PolicyTarget,
  Role,
  SpecialAssignment,
  Subject,
} from '@/domain';
import { PERMISSIONS, ROLES } from '@/domain';
import type { RouteId } from '@/lib/routes';
import { PERMISSION_CATALOGUE } from './permissions';
import { SPECIAL_ASSIGNABLE_PERMISSIONS } from './specialAssignments';
import { bindPolicy } from './boundPolicy';
import {
  buildSubject,
  defaultScope,
  personaSubject,
  roleSubject,
  subjectsByPersona,
} from '@/test/subjects';

import {
  allowedAnnouncementTransitions,
  allowedScopesFor,
  can,
  canCreateSpecialAssignment,
  canChangeMemberStatus,
  canManageMember,
  canPayFor,
  canPublishEvent,
  canPublishNewEvent,
  canRsvp,
  canVerifyAccount,
  canViewAnnouncement,
  canViewEvent,
  canViewMemberPrivateFields,
  canViewParticipants,
  canViewResource,
  checkAssignRole,
  effectivePermissions,
  isRestrictedSession,
  specialAssignmentState,
} from './policy';
import { COLUMNS, MATRIX, type Column, columnSubject, isNationalColumn } from './matrix';
import { ROLE_DEFINITIONS } from './roles';
import {
  ADMIN_TABS,
  RESTRICTED_ROUTES,
  ROUTE_ACCESS,
  canAccessRoute,
  visibleAdminTabs,
  visibleNavItems,
} from './routeAccess';
import { chapterScope, NATIONAL_SCOPE, resolveGrantScope, scopeCovers } from './scope';

const S = subjectsByPersona();
const NOW = new Date('2026-10-12T09:00:00.000Z');

const IN_CH1: PolicyTarget = { chapterId: 'ch-1' };
const OUT_CH4: PolicyTarget = { chapterId: 'ch-4' };
const NATIONAL: PolicyTarget = { chapterId: null, level: 'national' };

// ---------------------------------------------------------------------------------------------
// docs/ROLES-AND-PERMISSIONS.md §4 — the permission matrix, cell for cell
// ---------------------------------------------------------------------------------------------

describe('permission matrix (docs/ROLES-AND-PERMISSIONS.md §4)', () => {
  for (const row of MATRIX) {
    describe(row.capability, () => {
      const columns: Column[] = [...COLUMNS, 'ch_jc'];
      it.each(
        columns.map(
          (column) =>
            [column, row.cells[COLUMNS.indexOf(column === 'ch_jc' ? 'ch_sc' : column)]] as const,
        ),
      )('%s → %s', (column, cell) => {
        const subject = columnSubject(column);
        for (const permission of row.permissions) {
          if (row.target === 'self') {
            expect(can(subject, permission, { ownerId: subject.userId }, NOW)).toBe(cell !== '');
            expect(can(subject, permission, { ownerId: 'someone-else' }, NOW)).toBe(false);
            continue;
          }
          if (row.target === 'national') {
            expect(can(subject, permission, NATIONAL, NOW)).toBe(cell !== '');
            continue;
          }
          const allowedHere = cell !== '';
          const allowedElsewhere = (cell === 'Y' || cell === 'S') && isNationalColumn(column);
          expect(can(subject, permission, IN_CH1, NOW), `${permission} in ch-1`).toBe(allowedHere);
          expect(can(subject, permission, OUT_CH4, NOW), `${permission} in ch-4`).toBe(
            allowedElsewhere,
          );
        }
      });
    });
  }

  it('"S" means submit only: councillors and secretaries cannot publish', () => {
    for (const role of ['ch_sc', 'ch_jc', 'ch_sec'] as const) {
      expect(can(roleSubject(role), 'post.submit', IN_CH1, NOW)).toBe(true);
      expect(can(roleSubject(role), 'post.publish', IN_CH1, NOW)).toBe(false);
    }
  });

  it('the matrix covers every role', () => {
    expect([...COLUMNS, 'ch_jc'].filter((c) => c !== 'parent').sort()).toEqual([...ROLES].sort());
  });

  it('system administrators hold every permission', () => {
    const sysadmin = new Set(ROLE_DEFINITIONS.sysadmin.grants.map((g) => g.permission));
    expect([...sysadmin].sort()).toEqual([...PERMISSIONS].sort());
  });
});

// ---------------------------------------------------------------------------------------------
// Member types and the rules behind the matrix (§2, §5)
// ---------------------------------------------------------------------------------------------

describe('member types', () => {
  it('a person with no role reads everything in their chapter and publishes nothing', () => {
    for (const memberType of ['active', 'senior', 'advisor'] as const) {
      const subject = buildSubject(memberType, []);
      expect(can(subject, 'feed.read', IN_CH1, NOW)).toBe(true);
      expect(can(subject, 'chapter.read', IN_CH1, NOW)).toBe(true);
      expect(can(subject, 'ritual.read', IN_CH1, NOW)).toBe(true);
      // M2i.6: a draft for the own chapter, never publishing or an office's rights.
      expect(can(subject, 'post.create', IN_CH1, NOW)).toBe(true);
      expect(can(subject, 'post.publish', undefined, NOW)).toBe(false);
      expect(can(subject, 'post.approve', undefined, NOW)).toBe(false);
      expect(can(subject, 'event.create', undefined, NOW)).toBe(false);
    }
  });

  it('seniors have the same access as advisors, except adding events (M2i: only through an office)', () => {
    const perms = (s: Subject) =>
      effectivePermissions(s, NOW)
        .map((g) => g.permission)
        // M2i: event.add; M2e: chapter.setup.answer is the advisor type's alone.
        .filter((permission) => permission !== 'event.add' && permission !== 'chapter.setup.answer')
        .sort();
    expect(perms(buildSubject('senior', []))).toEqual(perms(buildSubject('advisor', [])));
    expect(can(buildSubject('advisor', []), 'event.add', IN_CH1, NOW)).toBe(true);
    expect(can(buildSubject('active', []), 'event.add', IN_CH1, NOW)).toBe(true);
    expect(can(buildSubject('senior', []), 'event.add', IN_CH1, NOW)).toBe(false);
    expect(can(buildSubject('parent', []), 'event.add', IN_CH1, NOW)).toBe(false);
  });

  it('parents never see the directory, never publish, and pay only for their linked children', () => {
    const parent = S.parent;
    expect(can(parent, 'chapter.read', IN_CH1, NOW)).toBe(false);
    // M2i.6: a parent writes and submits for the own chapter, nothing more.
    expect(can(parent, 'post.create', IN_CH1, NOW)).toBe(true);
    expect(can(parent, 'post.submit', IN_CH1, NOW)).toBe(true);
    expect(can(parent, 'post.create', OUT_CH4, NOW)).toBe(false);
    expect(can(parent, 'post.publish', undefined, NOW)).toBe(false);
    expect(can(parent, 'post.approve', undefined, NOW)).toBe(false);
    expect(can(parent, 'event.rsvp', undefined, NOW)).toBe(false);
    expect(canPayFor(parent, 'u-member', NOW)).toBe(true);
    expect(canPayFor(parent, parent.userId, NOW)).toBe(true);
    expect(canPayFor(parent, 'u-officer', NOW)).toBe(false);
  });

  it('members pay their own dues, never someone else’s', () => {
    expect(canPayFor(S.active_member, S.active_member.userId, NOW)).toBe(true);
    expect(canPayFor(S.active_member, 'u-officer', NOW)).toBe(false);
  });

  it('suspended, expelled and pending accounts hold no permissions at all', () => {
    for (const accountStatus of ['suspended', 'expelled', 'pending'] as const) {
      const subject = personaSubject('sysadmin', { accountStatus });
      expect(effectivePermissions(subject, NOW)).toEqual([]);
      expect(can(subject, 'feed.read', IN_CH1, NOW)).toBe(false);
    }
  });

  it('roles add up: one person can hold several, each at its own scope', () => {
    const subject = buildSubject('active', [
      { role: 'ch_sec', scope: chapterScope('ch-1') },
      { role: 'ch_chairman', scope: chapterScope('ch-5') },
    ]);
    expect(can(subject, 'post.approve', { chapterId: 'ch-5' }, NOW)).toBe(true);
    expect(can(subject, 'post.approve', IN_CH1, NOW)).toBe(false);
    expect(can(subject, 'post.submit', IN_CH1, NOW)).toBe(true);
    expect(can(subject, 'resource.upload', IN_CH1, NOW)).toBe(true);
  });

  it('national-only grants never reach chapter content (National Master Councillor)', () => {
    const natMc = roleSubject('nat_mc');
    expect(can(natMc, 'post.publish', NATIONAL, NOW)).toBe(true);
    expect(can(natMc, 'post.publish', IN_CH1, NOW)).toBe(false);
    expect(can(natMc, 'post.publish', undefined, NOW)).toBe(true);
    expect(allowedScopesFor(natMc, 'post.create', ['ch-1', 'ch-2'], NOW)).toEqual({
      national: true,
      chapterIds: ['ch-1'],
      multiChapter: false,
    });
  });
});

describe('scope resolution', () => {
  it('a national grant is capped by a chapter assignment (no escalation through scope)', () => {
    expect(
      resolveGrantScope('national', { level: 'chapter', chapterIds: ['ch-1'] }, 'ch-1'),
    ).toEqual({ level: 'chapter', chapterIds: ['ch-1'] });
    expect(resolveGrantScope('system', { level: 'national' }, 'ch-2')).toEqual({
      level: 'national',
    });
  });

  it('self scope covers only own records', () => {
    expect(scopeCovers({ level: 'self' }, { ownerId: 'u-1' }, 'u-1')).toBe(true);
    expect(scopeCovers({ level: 'self' }, { ownerId: 'u-2' }, 'u-1')).toBe(false);
    expect(scopeCovers({ level: 'self' }, { chapterId: 'ch-1' }, 'u-1')).toBe(false);
  });

  it('a capability check without target is true when held at any scope', () => {
    expect(can(S.chapter_secretary, 'post.create', undefined, NOW)).toBe(true);
    expect(can(S.active_member, 'post.create', undefined, NOW)).toBe(true);
    expect(can(S.active_member, 'post.publish', undefined, NOW)).toBe(false);
    expect(can(null, 'feed.read')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Special assignments
// ---------------------------------------------------------------------------------------------

function specialAssignment(overrides: Partial<SpecialAssignment> = {}): SpecialAssignment {
  return {
    id: 'sa-1',
    userId: 'u-member',
    permission: 'event.create',
    scope: { level: 'chapter', chapterIds: ['ch-1'] },
    startsAt: '2026-10-10T00:00:00.000Z',
    endsAt: '2026-10-20T00:00:00.000Z',
    reason: 'Helps organise the autumn service day',
    approverId: 'u-advisor',
    createdBy: 'u-admin',
    createdAt: '2026-10-09T00:00:00.000Z',
    revokedAt: null,
    revokedBy: null,
    revokeReason: null,
    ...overrides,
  };
}

describe('special assignment windows', () => {
  const cases: Array<[string, Partial<SpecialAssignment>, string, boolean]> = [
    ['before start', { startsAt: '2026-10-13T00:00:00.000Z' }, 'scheduled', false],
    ['active', {}, 'active', true],
    ['expired', { endsAt: '2026-10-11T00:00:00.000Z' }, 'expired', false],
    ['revoked', { revokedAt: '2026-10-11T00:00:00.000Z', revokedBy: 'u-admin' }, 'revoked', false],
  ];

  it.each(cases)('%s', (_label, overrides, state, grants) => {
    const sa = specialAssignment(overrides);
    const member = personaSubject('active_member', { specialAssignments: [sa] });
    expect(specialAssignmentState(sa, NOW)).toBe(state);
    expect(can(member, 'event.create', IN_CH1, NOW)).toBe(grants);
    expect(can(member, 'event.create', OUT_CH4, NOW)).toBe(false);
  });

  it('ignores assignments that belong to someone else', () => {
    const member = personaSubject('active_member', {
      specialAssignments: [specialAssignment({ userId: 'u-other' })],
    });
    expect(can(member, 'event.create', IN_CH1, NOW)).toBe(false);
  });

  it('reports the source of effective grants', () => {
    const member = personaSubject('active_member', { specialAssignments: [specialAssignment()] });
    const grants = effectivePermissions(member, NOW);
    expect(grants.find((g) => g.permission === 'event.create')).toMatchObject({
      source: 'special_assignment',
      sourceId: 'sa-1',
    });
    expect(grants.find((g) => g.permission === 'feed.read')).toMatchObject({
      source: 'member_type',
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Role assignment: system administrators alone (§5)
// ---------------------------------------------------------------------------------------------

describe('role assignment & escalation prevention', () => {
  const ch1 = chapterScope('ch-1');

  it('only system administrators assign roles', () => {
    for (const role of ROLES.filter((r) => r !== 'sysadmin')) {
      expect(checkAssignRole(roleSubject(role), 'ch_sc', ch1, { userId: 'u-x' }, NOW)).toEqual({
        allowed: false,
        reason: 'missing_permission',
      });
    }
    expect(checkAssignRole(S.sysadmin, 'ch_chairman', ch1, { userId: 'u-x' }, NOW)).toEqual({
      allowed: true,
    });
    expect(
      checkAssignRole(S.sysadmin, 'sysadmin', { level: 'system' }, { userId: 'u-x' }, NOW),
    ).toEqual({ allowed: true });
  });

  it('nobody grants themselves a role', () => {
    expect(
      checkAssignRole(S.sysadmin, 'nat_treas', { level: 'national' }, { userId: 'u-admin' }, NOW),
    ).toEqual({ allowed: false, reason: 'self_assignment' });
  });

  it('roles are assigned only at the scope level they are held at', () => {
    expect(
      checkAssignRole(S.sysadmin, 'ch_chairman', { level: 'national' }, { userId: 'u-x' }, NOW),
    ).toEqual({ allowed: false, reason: 'scope_not_allowed_for_role' });
    expect(checkAssignRole(S.sysadmin, 'nat_sec', ch1, { userId: 'u-x' }, NOW)).toEqual({
      allowed: false,
      reason: 'scope_not_allowed_for_role',
    });
  });

  it('special permissions: only what you hold, within your role.assign scope, never to yourself', () => {
    expect(canCreateSpecialAssignment(S.sysadmin, 'event.create', ch1, 'u-member', NOW)).toBe(true);
    expect(canCreateSpecialAssignment(S.sysadmin, 'event.create', ch1, 'u-admin', NOW)).toBe(false);
    expect(
      canCreateSpecialAssignment(S.chapter_chairman, 'event.create', ch1, 'u-member', NOW),
    ).toBe(false);
  });
});

describe('special assignments grant only allowlisted low-risk permissions (bug 10)', () => {
  const ch1 = chapterScope('ch-1');

  it('every allowlisted permission can still be granted by a system administrator', () => {
    for (const permission of SPECIAL_ASSIGNABLE_PERMISSIONS) {
      const scope = PERMISSION_CATALOGUE[permission].scopeLevels.includes('chapter')
        ? ch1
        : { level: 'national' as const };
      expect(canCreateSpecialAssignment(S.sysadmin, permission, scope, 'u-member', NOW)).toBe(true);
    }
  });

  it('event.create stays grantable', () => {
    expect(canCreateSpecialAssignment(S.sysadmin, 'event.create', ch1, 'u-member', NOW)).toBe(true);
  });

  it('everything else is refused, even for a system administrator', () => {
    const refused = PERMISSIONS.filter((p) => !SPECIAL_ASSIGNABLE_PERMISSIONS.includes(p));
    for (const permission of [
      'member.profile.read',
      'role.assign',
      'account.verify',
      'member.access.manage',
      'system.manage',
      'translation.publish',
      'post.approve',
      'event.approve',
      'chapter.update',
      'resource.archive',
      'email.send.mass',
      'notification.send.national',
      'notification.send.chapter',
      ...refused.filter((p) => /^(audit|integration|payment)\./.test(p)),
    ] as const) {
      expect(refused).toContain(permission);
      expect(canCreateSpecialAssignment(S.sysadmin, permission, ch1, 'u-member', NOW)).toBe(false);
    }
  });

  it('the allowlist holds exact codes only (no wildcards)', () => {
    for (const permission of SPECIAL_ASSIGNABLE_PERMISSIONS) {
      expect(PERMISSIONS).toContain(permission);
    }
    expect(SPECIAL_ASSIGNABLE_PERMISSIONS).toHaveLength(10);
  });
});

describe('role assignment through the bound policy forwards the target’s current roles (bug 5)', () => {
  const ch1 = chapterScope('ch-1');
  // A role.assign holder at national (not system) scope is subject to the rank guard.
  const nationalAssigner = buildSubject('advisor', [
    { role: 'sysadmin', scope: { level: 'national' } },
  ]);

  it('a caller cannot assign a role to someone who already holds a role at or above their own rank', () => {
    const bound = bindPolicy(nationalAssigner);
    expect(bound.checkAssignRole('ch_sc', ch1, { userId: 'u-x' })).toEqual({ allowed: true });
    expect(
      bound.checkAssignRole('ch_sc', ch1, { userId: 'u-x', currentRoles: ['sysadmin'] }),
    ).toEqual({ allowed: false, reason: 'target_outranks' });
    expect(bound.canAssignRole('ch_sc', ch1, { userId: 'u-x', currentRoles: ['sysadmin'] })).toBe(
      false,
    );
  });

  it('a role at or above the caller’s own rank is never assignable', () => {
    const bound = bindPolicy(buildSubject('advisor', [{ role: 'ch_chairman', scope: ch1 }]));
    expect(bound.canAssignRole('ch_chairman', ch1, { userId: 'u-x' })).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Announcements
// ---------------------------------------------------------------------------------------------

function post(status: AnnouncementStatus, overrides: Partial<Announcement> = {}): Announcement {
  return {
    id: 'a-1',
    status,
    audience: { scope: 'chapter', chapterIds: ['ch-1'], visibility: 'all_members' },
    chapterId: 'ch-1',
    pinned: false,
    translations: { en: { title: 'T', summary: 'S', body: 'B' } },
    translationStatus: { en: 'reviewed', bg: 'missing' },
    authorId: 'u-officer',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    submittedAt: null,
    publishedAt: null,
    archivedAt: null,
    reviewerId: null,
    reviewNote: null,
    attachments: [],
    relatedIds: [],
    photos: [],
    publicMirror: { requested: false, approvedBy: null, approvedAt: null },
    ...overrides,
  };
}

const nationalPost = (status: AnnouncementStatus) =>
  post(status, {
    audience: { scope: 'national', chapterIds: [], visibility: 'all_members' },
    chapterId: null,
    authorId: 'u-national-officer',
  });

describe('announcement workflow transitions', () => {
  const REVIEWER = {
    draft: ['edit', 'submit', 'publish'],
    submitted: ['edit', 'publish', 'return_to_draft'],
    published: ['edit', 'archive'],
    archived: ['restore'],
  };
  const NONE = { draft: [], submitted: [], published: [], archived: [] };
  const EXPECTED: Record<DemoPersonaId, Record<AnnouncementStatus, string[]>> = {
    active_member: NONE,
    parent: NONE,
    chapter_secretary: {
      draft: ['edit', 'submit'],
      submitted: ['withdraw'],
      published: [],
      archived: [],
    },
    chapter_chairman: REVIEWER,
    chapter_treasurer: NONE,
    national_coordinator: REVIEWER,
    sysadmin: REVIEWER,
  };

  for (const persona of Object.keys(EXPECTED) as DemoPersonaId[]) {
    it(`${persona} on a chapter (ch-1) announcement authored by the secretary`, () => {
      for (const status of ['draft', 'submitted', 'published', 'archived'] as const) {
        expect(allowedAnnouncementTransitions(S[persona], post(status), NOW)).toEqual(
          EXPECTED[persona][status],
        );
      }
    });
  }

  it('the Master Councillor publishes chapter posts but cannot approve submissions', () => {
    const mc = roleSubject('ch_mc');
    expect(allowedAnnouncementTransitions(mc, post('draft'), NOW)).toEqual([
      'edit',
      'submit',
      'publish',
    ]);
    expect(allowedAnnouncementTransitions(mc, post('submitted'), NOW)).toEqual([]);
  });

  it('chapter roles cannot touch national or other-chapter content', () => {
    for (const persona of ['chapter_secretary', 'chapter_chairman'] as const) {
      expect(allowedAnnouncementTransitions(S[persona], nationalPost('draft'), NOW)).toEqual([]);
      expect(
        allowedAnnouncementTransitions(
          S[persona],
          post('submitted', {
            chapterId: 'ch-4',
            audience: { scope: 'chapter', chapterIds: ['ch-4'], visibility: 'all_members' },
          }),
          NOW,
        ),
      ).toEqual([]);
    }
  });
});

describe('announcement visibility', () => {
  it('members and parents see national and own-chapter published content only', () => {
    for (const subject of [S.active_member, S.parent]) {
      expect(canViewAnnouncement(subject, nationalPost('published'), NOW)).toBe(true);
      expect(canViewAnnouncement(subject, post('published'), NOW)).toBe(true);
      expect(
        canViewAnnouncement(
          subject,
          post('published', {
            chapterId: 'ch-4',
            audience: { scope: 'chapter', chapterIds: ['ch-4'], visibility: 'all_members' },
          }),
          NOW,
        ),
      ).toBe(false);
      expect(canViewAnnouncement(subject, post('draft'), NOW)).toBe(false);
    }
  });

  it('leadership-only content is hidden from members without a publishing role', () => {
    const leadership = post('published', {
      audience: { scope: 'chapter', chapterIds: ['ch-1'], visibility: 'leadership' },
    });
    expect(canViewAnnouncement(S.active_member, leadership, NOW)).toBe(false);
    expect(canViewAnnouncement(S.chapter_treasurer, leadership, NOW)).toBe(false);
    expect(canViewAnnouncement(S.chapter_secretary, leadership, NOW)).toBe(true);
  });

  it('submissions are visible to their author and approvers in scope', () => {
    expect(canViewAnnouncement(S.chapter_secretary, post('submitted'), NOW)).toBe(true);
    expect(canViewAnnouncement(S.chapter_chairman, post('submitted'), NOW)).toBe(true);
    expect(canViewAnnouncement(S.active_member, post('submitted'), NOW)).toBe(false);
  });

  it('non-published visibility ignores the status (app.can_view_post_row)', () => {
    for (const status of ['draft', 'submitted', 'published', 'archived'] as const) {
      const row = post(status, {
        audience: { scope: 'chapter', chapterIds: ['ch-1'], visibility: 'all_members' },
      });
      if (status !== 'published') {
        expect(canViewAnnouncement(S.active_member, row, NOW), status).toBe(false);
        // Any one of update, publish, approve or archive over the audience is enough.
        expect(canViewAnnouncement(S.chapter_secretary, row, NOW), status).toBe(true);
        expect(canViewAnnouncement(S.chapter_chairman, row, NOW), status).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Events, resources, members
// ---------------------------------------------------------------------------------------------

function event(overrides: Partial<Event> = {}): Event {
  return {
    id: 'e-1',
    status: 'published',
    scope: 'chapter',
    chapterId: 'ch-1',
    category: 'meeting',
    translations: { en: { title: 'T', summary: 'S', description: 'D' } },
    translationStatus: { en: 'reviewed', bg: 'missing' },
    startsAt: '2026-10-20T15:00:00.000Z',
    endsAt: '2026-10-20T17:00:00.000Z',
    location: {
      name: { en: 'Hall', bg: 'Зала' },
      address: { en: '', bg: '' },
      online: false,
      url: null,
    },
    organizerId: 'u-officer',
    capacity: 30,
    registrationDeadline: null,
    participantVisibility: 'organizers',
    obligatoryDay: null,
    datePrecision: 'exact',
    photos: [],
    photoCount: 0,
    notes: [],
    cancelledReason: null,
    cancelledAt: null,
    publishedAt: '2026-10-01T00:00:00.000Z',
    imageUrl: null,
    createdBy: 'u-officer',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    needsDetails: false,
    revision: 1,
    addedByMember: false,
    ...overrides,
  };
}

describe('events', () => {
  it('publishing a draft is its approval: the Chairman approves, the Master Councillor cannot', () => {
    const draft = event({ status: 'draft' });
    expect(canPublishEvent(S.chapter_chairman, draft, NOW)).toBe(true);
    expect(canPublishEvent(roleSubject('ch_mc'), draft, NOW)).toBe(false);
    expect(canViewEvent(roleSubject('ch_mc'), draft, NOW)).toBe(true);
    expect(canViewEvent(S.active_member, draft, NOW)).toBe(false);
  });

  it('organizer-only participant lists are hidden from members, visible to event staff', () => {
    expect(canViewParticipants(S.active_member, event(), NOW)).toBe(false);
    expect(canViewParticipants(S.chapter_secretary, event(), NOW)).toBe(true);
    expect(canViewParticipants(S.national_coordinator, event(), NOW)).toBe(true);
  });

  it('RSVP requires a visible published event; parents do not RSVP', () => {
    expect(canRsvp(S.active_member, event(), NOW)).toBe(true);
    expect(canRsvp(S.active_member, event({ status: 'cancelled' }), NOW)).toBe(false);
    expect(canRsvp(S.active_member, event({ chapterId: 'ch-4' }), NOW)).toBe(false);
    expect(canRsvp(S.active_member, event({ scope: 'national', chapterId: null }), NOW)).toBe(true);
    expect(canRsvp(S.parent, event(), NOW)).toBe(false);
  });
});

describe('canPublishNewEvent (publishing straight from the editor)', () => {
  const chapter = { scope: 'chapter', chapterId: 'ch-1' } as const;
  const national = { scope: 'national', chapterId: null } as const;

  it('the Chairman publishes chapter events but not national ones', () => {
    expect(canPublishNewEvent(S.chapter_chairman, chapter, NOW)).toBe(true);
    expect(canPublishNewEvent(S.chapter_chairman, national, NOW)).toBe(false);
  });

  it('the Master Councillor and the Secretary cannot publish', () => {
    expect(canPublishNewEvent(roleSubject('ch_mc'), chapter, NOW)).toBe(false);
    expect(canPublishNewEvent(S.chapter_secretary, chapter, NOW)).toBe(false);
  });

  it('the national coordinator and the system administrator publish anywhere', () => {
    for (const subject of [S.national_coordinator, S.sysadmin]) {
      expect(canPublishNewEvent(subject, national, NOW)).toBe(true);
      expect(canPublishNewEvent(subject, chapter, NOW)).toBe(true);
    }
  });
});

describe('resources & member data', () => {
  const base = { chapterId: 'ch-1', status: 'active' as const, visibility: 'all_members' as const };

  it('resource visibility respects chapter, leadership and archive state', () => {
    expect(canViewResource(S.active_member, base, NOW)).toBe(true);
    expect(canViewResource(S.active_member, { ...base, chapterId: null }, NOW)).toBe(true);
    expect(canViewResource(S.active_member, { ...base, chapterId: 'ch-4' }, NOW)).toBe(false);
    expect(canViewResource(S.active_member, { ...base, visibility: 'leadership' }, NOW)).toBe(
      false,
    );
    expect(canViewResource(S.chapter_secretary, { ...base, status: 'archived' }, NOW)).toBe(true);
    expect(canViewResource(S.active_member, { ...base, status: 'archived' }, NOW)).toBe(false);
  });

  it('rituals are readable by members, advisors and parents', () => {
    const ritual = { ...base, chapterId: null, category: 'rituals' as const };
    for (const subject of [S.active_member, S.chapter_chairman, S.parent]) {
      expect(canViewResource(subject, ritual, NOW)).toBe(true);
    }
  });

  it('restricted member fields: self, roster managers in scope and national officers', () => {
    const ch1Member = { userId: 'u-x', chapterId: 'ch-1' };
    expect(
      canViewMemberPrivateFields(S.active_member, { userId: 'u-member', chapterId: 'ch-1' }, NOW),
    ).toBe(true);
    expect(canViewMemberPrivateFields(S.active_member, ch1Member, NOW)).toBe(false);
    expect(canViewMemberPrivateFields(S.chapter_treasurer, ch1Member, NOW)).toBe(false);
    expect(canViewMemberPrivateFields(S.chapter_secretary, ch1Member, NOW)).toBe(true);
    expect(canViewMemberPrivateFields(S.chapter_chairman, ch1Member, NOW)).toBe(true);
    expect(
      canViewMemberPrivateFields(S.chapter_chairman, { userId: 'u-y', chapterId: 'ch-4' }, NOW),
    ).toBe(false);
    expect(canViewMemberPrivateFields(S.national_coordinator, ch1Member, NOW)).toBe(false);
    expect(canViewMemberPrivateFields(S.sysadmin, ch1Member, NOW)).toBe(true);
  });

  it('account management and verification exclude yourself', () => {
    expect(canManageMember(S.chapter_chairman, { userId: 'u-x', chapterId: 'ch-1' }, NOW)).toBe(
      true,
    );
    expect(
      canManageMember(S.chapter_chairman, { userId: 'u-advisor', chapterId: 'ch-1' }, NOW),
    ).toBe(false);
    expect(canManageMember(S.chapter_treasurer, { userId: 'u-x', chapterId: 'ch-1' }, NOW)).toBe(
      false,
    );
    expect(
      canVerifyAccount(S.national_coordinator, { userId: 'u-x', chapterId: 'ch-4' }, NOW),
    ).toBe(true);
    expect(canVerifyAccount(S.chapter_chairman, { userId: 'u-x', chapterId: 'ch-1' }, NOW)).toBe(
      false,
    );
  });

  it('allowedScopesFor lists the audiences a subject may target', () => {
    const all = ['ch-1', 'ch-2', 'ch-3', 'ch-4'];
    expect(allowedScopesFor(S.chapter_secretary, 'post.create', all, NOW)).toEqual({
      national: false,
      chapterIds: ['ch-1'],
      multiChapter: false,
    });
    expect(allowedScopesFor(S.national_coordinator, 'post.create', all, NOW)).toEqual({
      national: true,
      chapterIds: all,
      multiChapter: true,
    });
    // M2i.6: the own chapter, never national, never several chapters.
    expect(allowedScopesFor(S.active_member, 'post.create', all, NOW)).toEqual({
      national: false,
      chapterIds: ['ch-1'],
      multiChapter: false,
    });
    expect(allowedScopesFor(S.parent, 'post.create', all, NOW)).toEqual({
      national: false,
      chapterIds: ['ch-1'],
      multiChapter: false,
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Navigation & routes
// ---------------------------------------------------------------------------------------------

describe('navigation visibility per persona', () => {
  const ids = (persona: DemoPersonaId) =>
    visibleNavItems(S[persona], 'sidebar', NOW).map((i) => i.id);
  const BASE = ['home', 'news', 'events', 'chapter', 'resources', 'notifications'];

  it.each<[DemoPersonaId, string[]]>([
    ['active_member', [...BASE, 'minutes', 'dues', 'abroad', 'helpdesk', 'profile']],
    [
      'parent',
      ['home', 'news', 'events', 'resources', 'notifications', 'dues', 'helpdesk', 'profile'],
    ],
    [
      'chapter_secretary',
      [
        ...BASE,
        'officerWorkspace',
        'content',
        'members',
        'invitations',
        'minutes',
        'dues',
        'abroad',
        'helpdesk',
        'profile',
      ],
    ],
    [
      'chapter_chairman',
      [
        ...BASE,
        'officerWorkspace',
        'content',
        'members',
        'invitations',
        'minutes',
        'admin',
        'treasury',
        'dues',
        'abroad',
        'helpdesk',
        'profile',
      ],
    ],
    [
      'chapter_treasurer',
      [...BASE, 'minutes', 'treasury', 'dues', 'abroad', 'helpdesk', 'profile'],
    ],
    [
      'national_coordinator',
      [
        ...BASE,
        'officerWorkspace',
        'content',
        'invitations',
        'verification',
        'helpdeskQueue',
        'minutes',
        'admin',
        'dues',
        'abroad',
        'helpdesk',
        'profile',
      ],
    ],
    [
      'sysadmin',
      [
        ...BASE,
        'officerWorkspace',
        'content',
        'members',
        'invitations',
        'verification',
        'helpdeskQueue',
        'minutes',
        'admin',
        'treasury',
        'dues',
        'abroad',
        'helpdesk',
        'profile',
      ],
    ],
  ])('%s sidebar', (persona, expected) => {
    expect(ids(persona)).toEqual(expected);
  });

  it('mobile bottom navigation: My Chapter is hidden from parents (it holds the directory)', () => {
    expect(visibleNavItems(S.active_member, 'mobileBottom', NOW).map((i) => i.id)).toEqual([
      'home',
      'news',
      'events',
      'chapter',
      'more',
    ]);
    expect(visibleNavItems(S.parent, 'mobileBottom', NOW).map((i) => i.id)).toEqual([
      'home',
      'news',
      'events',
      'more',
    ]);
  });

  it('a pending parent holds a restricted session: only the welcome route opens, no permission, no navigation', () => {
    const pendingParent = { ...S.parent, accountStatus: 'pending' as const };
    const pendingMember = { ...S.active_member, accountStatus: 'pending' as const };
    expect(isRestrictedSession(pendingParent)).toBe(true);
    expect(isRestrictedSession(S.parent)).toBe(false);
    expect(isRestrictedSession({ ...S.parent, accountStatus: 'suspended' })).toBe(false);
    expect(isRestrictedSession(pendingMember)).toBe(false);
    expect(isRestrictedSession(null)).toBe(false);
    for (const id of Object.keys(ROUTE_ACCESS) as RouteId[]) {
      expect(canAccessRoute(pendingParent, id, NOW), id).toBe(
        ROUTE_ACCESS[id].public ? true : RESTRICTED_ROUTES.includes(id),
      );
    }
    expect(RESTRICTED_ROUTES).toEqual(['welcome']);
    expect(effectivePermissions(pendingParent, NOW)).toEqual([]);
    expect(visibleNavItems(pendingParent, 'sidebar', NOW).map((i) => i.id)).toEqual([]);
  });

  it('DeMolay worldwide (/abroad) opens to every signed-in member type except parents', () => {
    for (const persona of [
      'active_member',
      'chapter_secretary',
      'chapter_chairman',
      'chapter_treasurer',
      'national_coordinator',
      'sysadmin',
    ] as const) {
      expect(canAccessRoute(S[persona], 'abroad', NOW), persona).toBe(true);
    }
    for (const memberType of ['active', 'senior', 'advisor'] as const) {
      expect(canAccessRoute(buildSubject(memberType, []), 'abroad', NOW), memberType).toBe(true);
    }
    expect(canAccessRoute(buildSubject('parent', []), 'abroad', NOW)).toBe(false);
    expect(canAccessRoute(S.parent, 'abroad', NOW)).toBe(false);
    expect(canAccessRoute(null, 'abroad', NOW)).toBe(false);
    expect(ROUTE_ACCESS.abroad).toEqual({ anyOf: ['event.rsvp', 'chapter.read'] });
  });

  it('route guards follow the same table', () => {
    expect(canAccessRoute(S.active_member, 'admin', NOW)).toBe(false);
    // M2i.6: members, advisors, seniors and parents write posts; the officers' workspace stays closed.
    expect(canAccessRoute(S.active_member, 'contentCreate', NOW)).toBe(true);
    expect(canAccessRoute(S.parent, 'contentCreate', NOW)).toBe(true);
    expect(canAccessRoute(S.active_member, 'officerWorkspace', NOW)).toBe(false);
    expect(canAccessRoute(S.parent, 'officerWorkspace', NOW)).toBe(false);
    expect(canAccessRoute(S.chapter_secretary, 'contentCreate', NOW)).toBe(true);
    // Submit-only officers find their own drafts on the Content page.
    expect(canAccessRoute(S.chapter_secretary, 'content', NOW)).toBe(true);
    // M2i.6: any author opens the page by address (the News page links to it), the sidebar stays for officers.
    expect(canAccessRoute(S.chapter_treasurer, 'content', NOW)).toBe(true);
    expect(canAccessRoute(S.parent, 'content', NOW)).toBe(true);
    expect(canAccessRoute(S.parent, 'chapter', NOW)).toBe(false);
    expect(canAccessRoute(S.national_coordinator, 'members', NOW)).toBe(false);
    expect(canAccessRoute(S.national_coordinator, 'verification', NOW)).toBe(true);
    expect(canAccessRoute(S.chapter_chairman, 'verification', NOW)).toBe(false);
    expect(canAccessRoute(null, 'signup', NOW)).toBe(true);
    expect(canAccessRoute(null, 'login', NOW)).toBe(true);
    expect(canAccessRoute(null, 'home', NOW)).toBe(false);
    expect(visibleAdminTabs(S.sysadmin, NOW)).toHaveLength(ADMIN_TABS.length);
    expect(canAccessRoute(S.chapter_chairman, 'admin', NOW)).toBe(true);
    expect(canAccessRoute(S.chapter_secretary, 'admin', NOW)).toBe(false);
  });

  const tabSections = (subject: Subject) => visibleAdminTabs(subject, NOW).map((t) => t.section);
  const nationalRole = (role: Role) => buildSubject('advisor', [{ role, scope: NATIONAL_SCOPE }]);

  it('Administration tabs: read-only roles, translators and sync by permission, everything for the sysadmin', () => {
    expect(tabSections(S.sysadmin)).toEqual(ADMIN_TABS.map((t) => t.section));
    expect(tabSections(S.national_coordinator)).toEqual(['roles', 'translations']);
    expect(tabSections(nationalRole('nat_coord'))).toEqual(['roles', 'translations']);
    // The people registry (M2d): the Executive Officer (EO), the National Representative and the
    // National Secretary read it; only the sysadmin also gets Waves.
    expect(tabSections(nationalRole('nat_rep'))).toEqual(['roles', 'translations', 'people']);
    for (const role of ['exec_director', 'nat_sec'] as const) {
      expect(tabSections(nationalRole(role))).toEqual(['roles', 'translations', 'sync', 'people']);
      expect(canAccessRoute(nationalRole(role), 'adminSync', NOW)).toBe(true);
    }
    for (const role of ROLES)
      expect(canAccessRoute(nationalRole(role), 'adminWaves', NOW), role).toBe(role === 'sysadmin');
    // nat_mc holds translation.create (nationalOnly) but not role.read.
    expect(tabSections(nationalRole('nat_mc'))).toEqual(['translations']);
    expect(tabSections(S.chapter_chairman)).toEqual(['roles']);
    expect(canAccessRoute(nationalRole('nat_rep'), 'adminSync', NOW)).toBe(false);
    expect(canAccessRoute(nationalRole('nat_coord'), 'adminSync', NOW)).toBe(false);
    expect(canAccessRoute(S.chapter_chairman, 'adminSync', NOW)).toBe(false);
    expect(canAccessRoute(S.chapter_chairman, 'adminTranslations', NOW)).toBe(false);
    for (const persona of [
      'chapter_secretary',
      'chapter_treasurer',
      'active_member',
      'parent',
    ] as const)
      expect(visibleAdminTabs(S[persona], NOW)).toHaveLength(0);
    // Only the sysadmin may open the other sections.
    for (const persona of ['chapter_chairman', 'national_coordinator'] as const)
      expect(canAccessRoute(S[persona], 'adminChapters', NOW)).toBe(false);
  });

  it('a national translation.create special assignment opens Translations and /admin only', () => {
    const grant = (scope: SpecialAssignment['scope']) =>
      personaSubject('active_member', {
        specialAssignments: [
          specialAssignment({
            permission: 'translation.create',
            scope,
            startsAt: '2026-10-01T00:00:00.000Z',
            endsAt: '2027-03-01T00:00:00.000Z',
          }),
        ],
      });
    const national = grant(NATIONAL_SCOPE);
    expect(tabSections(national)).toEqual(['translations']);
    expect(canAccessRoute(national, 'admin', NOW)).toBe(true);
    const chapter = grant({ level: 'chapter', chapterIds: ['ch-1'] });
    expect(tabSections(chapter)).toEqual([]);
    expect(canAccessRoute(chapter, 'admin', NOW)).toBe(false);
  });

  it('/admin opens exactly when a tab opens, for every persona and custom subject', () => {
    const translator = personaSubject('active_member', {
      specialAssignments: [
        specialAssignment({
          permission: 'translation.create',
          scope: NATIONAL_SCOPE,
          startsAt: '2026-10-01T00:00:00.000Z',
          endsAt: '2027-03-01T00:00:00.000Z',
        }),
      ],
    });
    const subjects: Subject[] = [
      ...Object.values(S),
      translator,
      ...ROLES.map((role) => nationalRole(role)),
    ];
    for (const subject of subjects)
      expect(canAccessRoute(subject, 'admin', NOW)).toBe(visibleAdminTabs(subject, NOW).length > 0);
  });

  it('the admin rule lists exactly the Administration tab routes, none using anyRoute itself', () => {
    expect([...(ROUTE_ACCESS.admin.anyRoute ?? [])]).toEqual(ADMIN_TABS.map((t) => t.routeId));
    for (const id of ROUTE_ACCESS.admin.anyRoute ?? [])
      expect(ROUTE_ACCESS[id].anyRoute).toBeUndefined();
  });
});

describe('integration.* holders', () => {
  it('only the sysadmin, the executive director and the national secretary hold them nationally', () => {
    for (const permission of ['integration.read', 'integration.manage'] as const) {
      const holders = ROLES.filter((role) =>
        effectivePermissions(
          buildSubject('advisor', [{ role, scope: defaultScope(role) }]),
          NOW,
        ).some(
          (g) =>
            g.permission === permission &&
            (g.scope.level === 'national' || g.scope.level === 'system'),
        ),
      );
      expect([...holders].sort()).toEqual(['exec_director', 'nat_sec', 'sysadmin']);
    }
  });
});

describe('payment holders (dues, M2f; owner answers of 2026-12-22)', () => {
  const holdersAt = (permission: (typeof PERMISSIONS)[number], levels: string[]) =>
    ROLES.filter((role) =>
      effectivePermissions(
        buildSubject('advisor', [{ role, scope: defaultScope(role) }]),
        NOW,
      ).some((g) => g.permission === permission && levels.includes(g.scope.level)),
    ).sort();

  it('the admins and the National Treasurer read all payments; only the Treasurers record', () => {
    expect(holdersAt('payment.read.all', ['national', 'system'])).toEqual([
      'exec_director',
      'nat_rep',
      'nat_sec',
      'nat_treas',
      'sysadmin',
    ]);
    expect(holdersAt('payment.record', ['national', 'system'])).toEqual(['nat_treas', 'sysadmin']);
    expect(holdersAt('payment.record', ['chapter'])).toEqual(['ch_treas']);
    expect(holdersAt('payment.read.chapter', ['chapter'])).toEqual(['ch_chairman', 'ch_treas']);
  });

  it('the National Secretary reads the oversight page and records nothing', () => {
    const nationalSecretary = roleSubject('nat_sec');
    expect(can(nationalSecretary, 'payment.read.all', NATIONAL, NOW)).toBe(true);
    expect(can(nationalSecretary, 'payment.record', NATIONAL, NOW)).toBe(false);
    expect(can(nationalSecretary, 'payment.record', IN_CH1, NOW)).toBe(false);
  });
});

describe('people registry holders (owner answers of 2026-12-22)', () => {
  const holdersAt = (permission: (typeof PERMISSIONS)[number], levels: string[]) =>
    ROLES.filter((role) =>
      effectivePermissions(
        buildSubject('advisor', [{ role, scope: defaultScope(role) }]),
        NOW,
      ).some((g) => g.permission === permission && levels.includes(g.scope.level)),
    ).sort();

  it('person.read, person.restricted.read, person.manage and wave.manage have exactly these holders', () => {
    const national = ['national', 'system'];
    expect(holdersAt('person.read', national)).toEqual([
      'exec_director',
      'nat_rep',
      'nat_sec',
      'sysadmin',
    ]);
    expect(holdersAt('person.restricted.read', national)).toEqual([
      'exec_director',
      'nat_rep',
      'sysadmin',
    ]);
    expect(holdersAt('person.manage', national)).toEqual(['exec_director', 'sysadmin']);
    expect(holdersAt('wave.manage', ['system', 'national', 'chapter'])).toEqual(['sysadmin']);
  });

  it('no chapter role holds any of them; only the Chairman, MC and Scribe hold person.chapter.read, at their chapter', () => {
    for (const permission of [
      'person.read',
      'person.restricted.read',
      'person.manage',
      'wave.manage',
    ] as const)
      expect(
        holdersAt(permission, ['chapter', 'multi_chapter', 'self']).filter((r) => r !== 'sysadmin'),
      ).toEqual([]);
    expect(holdersAt('person.chapter.read', ['chapter'])).toEqual([
      'ch_chairman',
      'ch_mc',
      'ch_sec',
    ]);
    for (const role of ['ch_chairman', 'ch_mc', 'ch_sec'] as const) {
      const subject = roleSubject(role);
      expect(can(subject, 'person.chapter.read', IN_CH1, NOW), role).toBe(true);
      expect(can(subject, 'person.chapter.read', OUT_CH4, NOW), role).toBe(false);
      expect(can(subject, 'person.chapter.read', NATIONAL, NOW), role).toBe(false);
    }
    for (const role of ROLES.filter(
      (r) => !['ch_chairman', 'ch_mc', 'ch_sec', 'sysadmin'].includes(r),
    ))
      expect(can(roleSubject(role), 'person.chapter.read', IN_CH1, NOW), role).toBe(false);
  });

  it('a member, a parent, an advisor and the Chapter Chairman fail every person and wave check at every scope', () => {
    const advisor = buildSubject('advisor', []);
    for (const subject of [S.active_member, S.parent, advisor, S.chapter_chairman])
      for (const permission of [
        'person.read',
        'person.restricted.read',
        'person.manage',
        'wave.manage',
      ] as const)
        for (const target of [undefined, IN_CH1, OUT_CH4, NATIONAL])
          expect(can(subject, permission, target, NOW), permission).toBe(false);
    expect(can(S.active_member, 'person.chapter.read', IN_CH1, NOW)).toBe(false);
    expect(can(advisor, 'person.chapter.read', IN_CH1, NOW)).toBe(false);
    expect(can(S.parent, 'person.chapter.read', IN_CH1, NOW)).toBe(false);
  });
});

describe('canChangeMemberStatus (shared by the roster buttons and the repository)', () => {
  const member = (status: AccountStatus, userId = 'u-x', chapterId = 'ch-1') => ({
    userId,
    chapterId,
    status,
  });
  const none: Array<{ role: Role }> = [];

  it('the secretary may act on ordinary members but not on peers or higher ranks', () => {
    expect(
      canChangeMemberStatus(S.chapter_secretary, member('suspended'), none, 'active', NOW),
    ).toBe(true);
    expect(
      canChangeMemberStatus(S.chapter_secretary, member('active'), none, 'expelled', NOW),
    ).toBe(true);
    expect(
      canChangeMemberStatus(
        S.chapter_secretary,
        member('active', 'u-treasurer'),
        [{ role: 'ch_treas' }],
        'suspended',
        NOW,
      ),
    ).toBe(false);
    expect(
      canChangeMemberStatus(
        S.chapter_secretary,
        member('active', 'u-advisor'),
        [{ role: 'ch_chairman' }],
        'suspended',
        NOW,
      ),
    ).toBe(false);
  });

  it('the chairman outranks the secretary; a suspended row offers reactivate and expel', () => {
    const secretary = [{ role: 'ch_sec' as Role }];
    expect(
      canChangeMemberStatus(
        S.chapter_chairman,
        member('active', 'u-officer'),
        secretary,
        'suspended',
        NOW,
      ),
    ).toBe(true);
    expect(
      canChangeMemberStatus(S.chapter_chairman, member('suspended'), none, 'active', NOW),
    ).toBe(true);
    expect(
      canChangeMemberStatus(S.chapter_chairman, member('suspended'), none, 'expelled', NOW),
    ).toBe(true);
  });

  it('expelled accounts are reactivated by system.manage only; chapter staff see no action', () => {
    expect(canChangeMemberStatus(S.chapter_chairman, member('expelled'), none, 'active', NOW)).toBe(
      false,
    );
    expect(canChangeMemberStatus(S.sysadmin, member('expelled'), none, 'active', NOW)).toBe(true);
    // A national member.access.manage holder is not exempt (SQL exempts system.manage only, A1).
    expect(
      canChangeMemberStatus(roleSubject('nat_rep'), member('expelled'), none, 'active', NOW),
    ).toBe(false);
  });

  it('a national manager obeys the rank rule; system.manage is the only exemption (A1)', () => {
    const natRep = roleSubject('nat_rep');
    const sysadminRole = [{ role: 'sysadmin' as Role }];
    expect(canChangeMemberStatus(natRep, member('active'), sysadminRole, 'suspended', NOW)).toBe(
      false,
    );
    expect(canChangeMemberStatus(natRep, member('active'), none, 'suspended', NOW)).toBe(true);
    expect(
      canChangeMemberStatus(S.sysadmin, member('active'), sysadminRole, 'suspended', NOW),
    ).toBe(true);
  });

  it('pending accounts never change status here: verification is the only way out (A2)', () => {
    for (const subject of [
      S.chapter_chairman,
      S.chapter_secretary,
      S.sysadmin,
      roleSubject('nat_rep'),
    ]) {
      expect(canChangeMemberStatus(subject, member('pending'), none, 'active', NOW)).toBe(false);
      expect(canChangeMemberStatus(subject, member('pending'), none, 'suspended', NOW)).toBe(false);
    }
    expect(canChangeMemberStatus(S.sysadmin, member('active'), none, 'pending', NOW)).toBe(false);
  });

  it('never allows acting on yourself, in another chapter, or without member.access.manage', () => {
    expect(
      canChangeMemberStatus(
        S.chapter_chairman,
        member('active', 'u-advisor'),
        none,
        'suspended',
        NOW,
      ),
    ).toBe(false);
    expect(
      canChangeMemberStatus(
        S.chapter_chairman,
        member('active', 'u-y', 'ch-4'),
        none,
        'suspended',
        NOW,
      ),
    ).toBe(false);
    expect(
      canChangeMemberStatus(S.chapter_treasurer, member('active'), none, 'suspended', NOW),
    ).toBe(false);
    expect(
      canChangeMemberStatus(S.national_coordinator, member('active'), none, 'suspended', NOW),
    ).toBe(false);
    expect(canChangeMemberStatus(null, member('active'), none, 'suspended', NOW)).toBe(false);
  });

  it('uses every role of a multi-role subject for the rank rule', () => {
    const multi = buildSubject(
      'advisor',
      [
        { role: 'ch_sec', scope: chapterScope('ch-1') },
        { role: 'ch_chairman', scope: chapterScope('ch-1') },
      ],
      { userId: 'u-multi' },
    );
    expect(
      canChangeMemberStatus(
        multi,
        member('active', 'u-officer'),
        [{ role: 'ch_sec' }],
        'suspended',
        NOW,
      ),
    ).toBe(true);
    expect(
      canChangeMemberStatus(
        multi,
        member('active', 'u-treasurer'),
        [{ role: 'ch_treas' }],
        'suspended',
        NOW,
      ),
    ).toBe(true);
    expect(
      canChangeMemberStatus(
        multi,
        member('active', 'u-peer'),
        [{ role: 'ch_chairman' }],
        'suspended',
        NOW,
      ),
    ).toBe(false);
  });
});

describe('chapter governance holders (M2e; owner answers of 2026-12-22 and 2026-12-24)', () => {
  const holdersAt = (permission: (typeof PERMISSIONS)[number], levels: string[]) =>
    ROLES.filter((role) =>
      effectivePermissions(buildSubject('parent', [{ role, scope: defaultScope(role) }]), NOW).some(
        (g) => g.permission === permission && levels.includes(g.scope.level),
      ),
    ).sort();
  const national = ['national', 'system'];

  it('office.record: the Chairman, the MC and the Scribe at their chapter, and the sysadmin', () => {
    expect(holdersAt('office.record', ['chapter'])).toEqual(['ch_chairman', 'ch_mc', 'ch_sec']);
    expect(holdersAt('office.record', national)).toEqual(['sysadmin']);
    for (const role of ['ch_sc', 'ch_jc', 'ch_treas', 'nat_mc', 'nat_coord'] as const)
      expect(can(roleSubject(role), 'office.record', IN_CH1, NOW), role).toBe(false);
  });

  it('minutes.draft comes from the Scribe role only; the councillors draft from their office term', () => {
    expect(holdersAt('minutes.draft', ['chapter'])).toEqual(['ch_sec']);
    expect(holdersAt('minutes.draft', national)).toEqual(['sysadmin']);
    for (const role of ['ch_mc', 'ch_sc', 'ch_jc', 'ch_chairman'] as const)
      expect(can(roleSubject(role), 'minutes.draft', IN_CH1, NOW), role).toBe(false);
  });

  it('minutes.approve: the MC and the Chairman at their chapter, and the sysadmin', () => {
    expect(holdersAt('minutes.approve', ['chapter'])).toEqual(['ch_chairman', 'ch_mc']);
    expect(holdersAt('minutes.approve', national)).toEqual(['sysadmin']);
  });

  it('national readers: every national role reads minutes, only the admins read the ballot', () => {
    expect(holdersAt('minutes.read', national)).toEqual([
      'exec_director',
      'nat_coord',
      'nat_mc',
      'nat_rep',
      'nat_sec',
      'nat_treas',
      'sysadmin',
    ]);
    expect(holdersAt('minutes.ballot.read', national)).toEqual([
      'exec_director',
      'nat_rep',
      'nat_sec',
      'sysadmin',
    ]);
  });

  it('every member of the chapter reads its minutes and ballot; parents never; other chapters never', () => {
    for (const memberType of ['active', 'senior', 'advisor'] as const) {
      const subject = buildSubject(memberType, []);
      for (const permission of ['minutes.read', 'minutes.ballot.read'] as const) {
        expect(can(subject, permission, IN_CH1, NOW), `${memberType} ${permission}`).toBe(true);
        expect(can(subject, permission, OUT_CH4, NOW), `${memberType} ${permission}`).toBe(false);
      }
    }
    for (const permission of ['minutes.read', 'minutes.ballot.read', 'office.record'] as const)
      expect(can(S.parent, permission, IN_CH1, NOW), permission).toBe(false);
    expect(can(roleSubject('nat_coord'), 'minutes.ballot.read', OUT_CH4, NOW)).toBe(false);
    expect(can(roleSubject('nat_coord'), 'minutes.read', OUT_CH4, NOW)).toBe(true);
  });

  it('chapter.setup.answer: the Chairman, the MC and the advisor member type at their chapter', () => {
    expect(holdersAt('chapter.setup.answer', ['chapter'])).toEqual(['ch_chairman', 'ch_mc']);
    expect(can(buildSubject('advisor', []), 'chapter.setup.answer', IN_CH1, NOW)).toBe(true);
    expect(can(buildSubject('active', []), 'chapter.setup.answer', IN_CH1, NOW)).toBe(false);
    expect(can(buildSubject('senior', []), 'chapter.setup.answer', IN_CH1, NOW)).toBe(false);
    expect(can(S.parent, 'chapter.setup.answer', IN_CH1, NOW)).toBe(false);
  });
});

describe('chapter governance routes (M2e.0 d)', () => {
  it('Offices opens for chapter readers, the minutes routes for minutes readers; parents get neither', () => {
    for (const persona of ['active_member', 'chapter_secretary', 'national_coordinator'] as const) {
      for (const route of ['chapterOffices', 'minutes', 'minutesNew', 'minutesDetail'] as const)
        expect(canAccessRoute(S[persona], route, NOW), `${persona} ${route}`).toBe(true);
    }
    for (const route of ['chapterOffices', 'minutes', 'minutesNew', 'minutesDetail'] as const)
      expect(canAccessRoute(S.parent, route, NOW), route).toBe(false);
  });
});
