import { describe, expect, it } from 'vitest';

import { bindPolicy } from '@/auth/boundPolicy';
import { ROUTE_ACCESS } from '@/auth/routeAccess';
import { TOUR_KEYS, type DemoPersonaId, type Role, type Subject, type TourKey } from '@/domain';
import { flattenKeys, buildResources } from '@/i18n/resources';
import { personaSubject, roleSubject } from '@/test/subjects';

import {
  TOUR_CARD_CAP,
  TOUR_CARD_CAP_OFFICE,
  TOUR_SET_CARDS,
  applicableSets,
  planTour,
} from './tourSets';

const NOTHING_SEEN: ReadonlySet<TourKey> = new Set();

function ids(subject: Subject, seen: ReadonlySet<TourKey> = NOTHING_SEEN): string[] {
  const plan = planTour(
    subject.memberType,
    subject.roles.map((r) => r.role),
    seen,
    bindPolicy(subject),
  );
  return plan.cards.map((c) => c.card.id);
}

const plan = (persona: DemoPersonaId) => {
  const subject = personaSubject(persona);
  return planTour(
    subject.memberType,
    subject.roles.map((r) => r.role),
    NOTHING_SEEN,
    bindPolicy(subject),
  );
};

describe('card text', () => {
  const resources = buildResources();
  for (const locale of ['en', 'bg'] as const) {
    it(`has a title and two lines for every card in ${locale}`, () => {
      const have = new Set(flattenKeys(resources[locale]));
      const missing: string[] = [];
      for (const cards of Object.values(TOUR_SET_CARDS)) {
        for (const card of cards) {
          for (const part of ['title', 'line1', 'line2']) {
            if (!have.has(`tours.cards.${card.id}.${part}`)) {
              missing.push(`${card.id}.${part}`);
            }
          }
        }
      }
      expect(missing).toEqual([]);
    });
  }

  it('has the three install texts and the dialog strings in both languages', () => {
    const resources2 = buildResources();
    for (const locale of ['en', 'bg'] as const) {
      const have = new Set(flattenKeys(resources2[locale]));
      for (const key of [
        'tours.cards.install.title',
        'tours.cards.install.ios',
        'tours.cards.install.android',
        'tours.cards.install.desktop',
        'tours.cards.install.iosFormal',
        'tours.cards.install.androidFormal',
        'tours.cards.install.desktopFormal',
        'tours.dialog.progress',
        'tours.dialog.skip',
        'tours.dialog.open',
        'tours.replay',
      ]) {
        expect(have.has(key), `${locale} ${key}`).toBe(true);
      }
    }
  });
});

describe('the sets', () => {
  it('only name keys of the allowlist, and the reserved dues set has no cards yet', () => {
    expect(Object.keys(TOUR_SET_CARDS).sort()).toEqual([...TOUR_KEYS].sort());
    expect(TOUR_SET_CARDS.active_dues).toEqual([]);
  });

  it('point only at screens that exist and carry a link, except the informing cards', () => {
    for (const cards of Object.values(TOUR_SET_CARDS)) {
      for (const card of cards) {
        if (card.route) {
          expect(ROUTE_ACCESS[card.route], card.id).toBeDefined();
          expect(card.to, card.id).toBeTypeOf('function');
        } else {
          expect(card.to, card.id).toBeUndefined();
        }
      }
    }
  });

  it('chooses the member-type set, then one set per office', () => {
    expect(applicableSets('active', [])).toEqual(['member']);
    expect(applicableSets('senior', [])).toEqual(['member']);
    expect(applicableSets('advisor', [])).toEqual(['member']);
    expect(applicableSets('parent', [])).toEqual(['parent']);
    expect(applicableSets('active', ['ch_sec', 'ch_mc'] as Role[])).toEqual([
      'member',
      'ch_mc',
      'ch_sec',
    ]);
    expect(applicableSets('advisor', ['nat_rep', 'sysadmin'] as Role[])).toEqual([
      'member',
      'national',
      'sysadmin',
    ]);
    expect(applicableSets('advisor', ['advisor', 'ch_sc'] as Role[])).toEqual(['member']);
  });
});

describe('what each person sees', () => {
  it('an active member gets the short member tour with the add-event card', () => {
    expect(ids(personaSubject('active_member'))).toEqual([
      'news',
      'eventsAdd',
      'resources',
      'chapter',
      'search',
      'helpdesk',
      'profile',
    ]);
  });

  it('a senior has no add-event right, so he gets the plain calendar card', () => {
    const senior = roleSubject('advisor', { memberType: 'senior' });
    const list = ids({ ...senior, roles: [] });
    expect(list).toContain('events');
    expect(list).not.toContain('eventsAdd');
  });

  it('a parent gets the parents set only, without the directory', () => {
    expect(ids(personaSubject('parent'))).toEqual([
      'parentNews',
      'parentEvents',
      'parentResources',
      'parentConsents',
      'parentHelp',
    ]);
  });

  it('the Secretary gets two member cards then the roster, placeholders, attendance and documents', () => {
    expect(ids(personaSubject('chapter_secretary'))).toEqual([
      'news',
      'eventsAdd',
      'roster',
      'eventsFill',
      'attendance',
      'documents',
    ]);
  });

  it('the Master Councilor gets the workspace, new event, placeholders and new post', () => {
    expect(ids(roleSubject('ch_mc'))).toEqual([
      'news',
      'eventsAdd',
      'workspace',
      'eventCreate',
      'eventsFill',
      'postCreate',
    ]);
  });

  it('the Chairman gets approvals first, and the library card is replaced by documents', () => {
    const list = ids(personaSubject('chapter_chairman'));
    expect(list).toEqual([
      'news',
      'eventsAdd',
      'postApprovals',
      'eventApprovals',
      'workspace',
      'roster',
      'eventsFill',
      'documents',
    ]);
    expect(list).not.toContain('resources');
  });

  it('the Treasurer gets a "coming" dues card and no dues screen is linked', () => {
    const list = ids(personaSubject('chapter_treasurer'));
    expect(list).toEqual(['news', 'eventsAdd', 'duesComing']);
    expect(TOUR_SET_CARDS.ch_treas[0]?.to).toBeUndefined();
  });

  it('a national officer gets the national set', () => {
    expect(ids(personaSubject('national_coordinator'))).toEqual([
      'news',
      'eventsAdd',
      'nationalEvents',
      'nationalPosts',
      'postApprovals',
      'eventApprovals',
      'accounts',
      'invitations',
    ]);
  });

  it('the National Master Councilor only gets the national posts card of the national set', () => {
    expect(ids(roleSubject('nat_mc'))).toEqual(['news', 'eventsAdd', 'nationalPosts']);
  });

  it('the administrator gets admin cards, not a tour of member cards', () => {
    const list = ids(personaSubject('sysadmin'));
    expect(list.length).toBeLessThanOrEqual(TOUR_CARD_CAP_OFFICE);
    for (const wanted of ['console', 'roles', 'audit', 'libraryUploads', 'twoStep', 'people']) {
      expect(list, wanted).toContain(wanted);
    }
    const memberCards = list.filter((id) => ['news', 'eventsAdd', 'events'].includes(id));
    expect(memberCards.length).toBeLessThanOrEqual(2);
    expect(list.indexOf('console')).toBeGreaterThan(-1);
  });

  it('a sysadmin without a national role also sees the people registry card of the admin set', () => {
    const subject = roleSubject('sysadmin');
    expect(ids(subject)).toContain('people');
  });
});

describe('rules', () => {
  it('a role given later shows only its own set', () => {
    const subject = personaSubject('chapter_treasurer');
    expect(ids(subject, new Set<TourKey>(['member']))).toEqual(['duesComing']);
    expect(ids(subject, new Set<TourKey>(['member', 'ch_treas']))).toEqual([]);
  });

  it('keeps the cap: 7 without an office, 14 with one, and every set keeps its first card', () => {
    for (const persona of ['active_member', 'parent'] as const) {
      expect(plan(persona).cards.length).toBeLessThanOrEqual(TOUR_CARD_CAP);
    }
    const heavy = roleSubject('sysadmin', {});
    const everything: Subject = {
      ...heavy,
      roles: [
        ...heavy.roles,
        ...(['nat_rep', 'ch_chairman', 'ch_sec'] as Role[]).map((role) => ({
          role,
          scope: roleSubject(role).roles[0]!.scope,
        })),
      ],
    };
    const result = planTour(
      everything.memberType,
      everything.roles.map((r) => r.role),
      NOTHING_SEEN,
      bindPolicy(everything),
    );
    expect(result.cards.length).toBeLessThanOrEqual(TOUR_CARD_CAP_OFFICE);
    for (const set of result.sets) {
      expect(set.cards[0]?.id, set.key).toBe(TOUR_SET_CARDS[set.key][0]?.id ?? set.cards[0]?.id);
      expect(set.cards.length, set.key).toBeGreaterThanOrEqual(1);
    }
  });

  it('drops a card whose screen the person may not open', () => {
    // a parent holds no chapter.read: no directory card, and no workspace
    expect(ids(personaSubject('parent'))).not.toContain('chapter');
  });

  it('shows a set only when it has a card, so an empty set is never marked seen', () => {
    const subject = personaSubject('parent');
    const result = planTour(
      subject.memberType,
      [],
      new Set<TourKey>(['parent']),
      bindPolicy(subject),
    );
    expect(result.sets).toEqual([]);
  });
});
