import { describe, expect, it } from 'vitest';

import type { Announcement, AnnouncementTranslation, Audience } from '@/domain';
import { personaSubject, subjectsByPersona } from '@/test/subjects';

import {
  applyAnnouncementTransition,
  audienceAddressesChapter,
  canTransitionFrom,
  compareFeedOrder,
  isInAudience,
  isManagedPost,
  matchesFeed,
  normalizeAudience,
  isOnPublicSite,
  owningChapterId,
  publicMirrorState,
  publicSignOffBy,
  resolvePublicMirror,
  selectAudience,
} from './announcements';

const S = subjectsByPersona();
const NOW = new Date('2026-10-12T09:00:00.000Z');

const EN: AnnouncementTranslation = {
  title: 'Spring service day',
  summary: 'Join us on Saturday.',
  body: 'First paragraph.\n\nSecond paragraph.',
};
const BG: AnnouncementTranslation = {
  title: 'Пролетен ден на доброволчеството',
  summary: 'Елате в събота.',
  body: 'Първи абзац.\n\nВтори абзац.',
};

const audience = (
  scope: Audience['scope'],
  chapterIds: string[] = [],
  visibility: Audience['visibility'] = 'all_members',
): Audience => ({ scope, chapterIds, visibility });

function post(overrides: Partial<Announcement> = {}): Announcement {
  const base: Announcement = {
    id: 'ann-test',
    status: 'draft',
    audience: audience('chapter', ['ch-1']),
    chapterId: 'ch-1',
    pinned: false,
    translations: { en: EN, bg: BG },
    translationStatus: { en: 'reviewed', bg: 'reviewed' },
    authorId: 'u-officer',
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    submittedAt: null,
    publishedAt: null,
    archivedAt: null,
    reviewerId: null,
    reviewNote: null,
    attachments: [],
    relatedIds: [],
    photos: [],
    publicMirror: { requested: false, approvedBy: null, approvedAt: null },
  };
  return { ...base, ...overrides };
}

describe('audience helpers', () => {
  it('normalises audiences per scope', () => {
    expect(normalizeAudience(audience('national', ['ch-1']))).toEqual(audience('national'));
    expect(normalizeAudience(audience('chapter', ['ch-2', 'ch-3']))).toEqual(
      audience('chapter', ['ch-2']),
    );
    expect(normalizeAudience(audience('multi_chapter', ['ch-2', 'ch-4', 'ch-2']))).toEqual(
      audience('multi_chapter', ['ch-2', 'ch-4']),
    );
  });

  it('derives the owning chapter and addressed chapters', () => {
    expect(owningChapterId(audience('chapter', ['ch-2']))).toBe('ch-2');
    expect(owningChapterId(audience('multi_chapter', ['ch-2', 'ch-4']))).toBeNull();
    expect(owningChapterId(audience('national'))).toBeNull();
    expect(audienceAddressesChapter(audience('multi_chapter', ['ch-2', 'ch-4']), 'ch-4')).toBe(
      true,
    );
    expect(audienceAddressesChapter(audience('national'), 'ch-1')).toBe(false);
  });

  it('filters the All / National / My chapter feeds', () => {
    const national = post({ audience: audience('national'), chapterId: null });
    const ch1 = post();
    const multi = post({ audience: audience('multi_chapter', ['ch-1', 'ch-5']), chapterId: null });
    const other = post({ audience: audience('chapter', ['ch-4']), chapterId: 'ch-4' });
    expect(
      [national, ch1, multi, other].filter((p) => matchesFeed(p, 'all', ['ch-1'])),
    ).toHaveLength(4);
    expect(matchesFeed(national, 'national', ['ch-1'])).toBe(true);
    expect(matchesFeed(ch1, 'national', ['ch-1'])).toBe(false);
    expect(
      [national, ch1, multi, other].filter((p) => matchesFeed(p, 'chapter', ['ch-1'])),
    ).toEqual([ch1, multi]);
  });
});

describe('audience matching (published content)', () => {
  const published = (a: Audience) =>
    post({ status: 'published', audience: a, chapterId: owningChapterId(a) });

  it('national all-members content reaches everyone', () => {
    const p = published(audience('national'));
    for (const subject of Object.values(S)) expect(isInAudience(subject, p, NOW)).toBe(true);
  });

  it('chapter content reaches that chapter and national roles only', () => {
    const p = published(audience('chapter', ['ch-1']));
    expect(isInAudience(S.active_member, p, NOW)).toBe(true);
    expect(isInAudience(S.chapter_secretary, p, NOW)).toBe(true);
    expect(isInAudience(S.national_coordinator, p, NOW)).toBe(true);
    expect(isInAudience(personaSubject('active_member', { homeChapterId: 'ch-4' }), p, NOW)).toBe(
      false,
    );
  });

  it('multi-chapter content reaches every addressed chapter', () => {
    const p = published(audience('multi_chapter', ['ch-2', 'ch-4']));
    expect(isInAudience(personaSubject('active_member', { homeChapterId: 'ch-2' }), p, NOW)).toBe(
      true,
    );
    expect(isInAudience(personaSubject('active_member', { homeChapterId: 'ch-4' }), p, NOW)).toBe(
      true,
    );
    expect(isInAudience(S.active_member, p, NOW)).toBe(false);
  });

  it('leadership content is hidden from ordinary members', () => {
    const chapterLeaders = published(audience('chapter', ['ch-1'], 'leadership'));
    expect(isInAudience(S.active_member, chapterLeaders, NOW)).toBe(false);
    expect(isInAudience(S.chapter_secretary, chapterLeaders, NOW)).toBe(true);
    expect(isInAudience(S.chapter_chairman, chapterLeaders, NOW)).toBe(true);
    const nationalLeaders = published(audience('national', [], 'leadership'));
    expect(isInAudience(S.active_member, nationalLeaders, NOW)).toBe(false);
    expect(isInAudience(S.chapter_secretary, nationalLeaders, NOW)).toBe(true);
    expect(isInAudience(S.sysadmin, nationalLeaders, NOW)).toBe(true);
  });

  it('selects recipients among candidates', () => {
    const p = published(audience('chapter', ['ch-1'], 'leadership'));
    const candidates = Object.entries(S).map(([role, subject]) => ({ role, subject }));
    expect(selectAudience(p, candidates, NOW).map((c) => c.role)).toEqual([
      'chapter_secretary',
      'chapter_chairman',
      'national_coordinator',
      'sysadmin',
    ]);
  });

  it('orders pinned first, then newest publication', () => {
    const a = post({ pinned: false, publishedAt: '2026-10-10T09:00:00.000Z' });
    const b = post({ pinned: true, publishedAt: '2026-09-01T09:00:00.000Z' });
    const c = post({ pinned: false, publishedAt: '2026-10-11T09:00:00.000Z' });
    expect([a, b, c].sort(compareFeedOrder)).toEqual([b, c, a]);
  });
});

describe('workflow state machine', () => {
  const ctx = { actorId: 'u-advisor', now: NOW };

  it('knows which statuses each action starts from', () => {
    expect(canTransitionFrom('draft', 'submit')).toBe(true);
    expect(canTransitionFrom('submitted', 'submit')).toBe(false);
    expect(canTransitionFrom('published', 'archive')).toBe(true);
    expect(canTransitionFrom('archived', 'publish')).toBe(false);
  });

  it('draft → submitted → published → archived → draft', () => {
    const submitted = applyAnnouncementTransition(post(), 'submit', ctx);
    expect(submitted).toMatchObject({
      ok: true,
      post: { status: 'submitted', submittedAt: NOW.toISOString() },
    });
    if (!submitted.ok) throw new Error('unreachable');
    const published = applyAnnouncementTransition(submitted.post, 'publish', ctx);
    expect(published).toMatchObject({
      ok: true,
      post: { status: 'published', publishedAt: NOW.toISOString(), reviewerId: 'u-advisor' },
    });
    if (!published.ok) throw new Error('unreachable');
    const archived = applyAnnouncementTransition(
      { ...published.post, pinned: true },
      'archive',
      ctx,
    );
    expect(archived).toMatchObject({ ok: true, post: { status: 'archived', pinned: false } });
    if (!archived.ok) throw new Error('unreachable');
    const restored = applyAnnouncementTransition(archived.post, 'restore', ctx);
    expect(restored).toMatchObject({
      ok: true,
      post: { status: 'draft', publishedAt: null, archivedAt: null, submittedAt: null },
    });
  });

  it('withdraw and return-to-draft send a submission back to draft', () => {
    const submitted = post({ status: 'submitted', submittedAt: NOW.toISOString() });
    expect(applyAnnouncementTransition(submitted, 'withdraw', ctx)).toMatchObject({
      ok: true,
      post: { status: 'draft', submittedAt: null },
    });
    expect(
      applyAnnouncementTransition(submitted, 'return_to_draft', { ...ctx, note: '  ' }),
    ).toEqual({ ok: false, reason: 'note_required' });
    expect(
      applyAnnouncementTransition(submitted, 'return_to_draft', { ...ctx, note: 'Add the date.' }),
    ).toMatchObject({
      ok: true,
      post: { status: 'draft', reviewNote: 'Add the date.', reviewerId: 'u-advisor' },
    });
  });

  it('rejects invalid transitions', () => {
    expect(applyAnnouncementTransition(post(), 'archive', ctx)).toEqual({
      ok: false,
      reason: 'invalid_transition',
    });
    expect(applyAnnouncementTransition(post({ status: 'published' }), 'submit', ctx)).toEqual({
      ok: false,
      reason: 'invalid_transition',
    });
  });

  it('requires complete EN and BG versions to submit or publish', () => {
    const englishOnly = post({ translations: { en: EN } });
    expect(applyAnnouncementTransition(englishOnly, 'submit', ctx)).toEqual({
      ok: false,
      reason: 'translations_incomplete',
    });
    const partialBg = post({ translations: { en: EN, bg: { ...BG, body: ' ' } } });
    expect(applyAnnouncementTransition(partialBg, 'publish', ctx)).toEqual({
      ok: false,
      reason: 'translations_incomplete',
    });
  });
});

describe('Europe audience', () => {
  it('normalises like national content and has its own feed filter', () => {
    const europe = normalizeAudience(audience('europe', ['ch-1', 'ch-2']));
    expect(europe).toEqual(audience('europe'));
    expect(owningChapterId(europe)).toBeNull();
    expect(audienceAddressesChapter(europe, 'ch-1')).toBe(false);
    expect(matchesFeed({ audience: europe }, 'europe', ['ch-1'])).toBe(true);
    expect(matchesFeed({ audience: europe }, 'national', ['ch-1'])).toBe(false);
    expect(matchesFeed({ audience: europe }, 'chapter', ['ch-1'])).toBe(false);
    expect(matchesFeed({ audience: audience('national') }, 'europe', ['ch-1'])).toBe(false);
  });

  it('reaches every member and parent, like national content', () => {
    const post = { audience: audience('europe'), chapterId: null, authorId: 'u-x' };
    expect(isInAudience(S.active_member, post, NOW)).toBe(true);
    expect(isInAudience(S.parent, post, NOW)).toBe(true);
  });
});

describe('public news page sign-off', () => {
  const signOff = (authorIsAdult: boolean, actorIsAdult: boolean, actorMayApprove: boolean) => ({
    actorId: 'u-actor',
    authorIsAdult,
    actorIsAdult,
    actorMayApprove,
  });

  it('an adult author needs no extra approval; a minor needs an adult approver', () => {
    expect(publicSignOffBy(signOff(true, true, false))).toBe('u-actor');
    expect(publicSignOffBy(signOff(true, true, true))).toBe('u-actor');
    expect(publicSignOffBy(signOff(false, true, true))).toBe('u-actor');
    expect(publicSignOffBy(signOff(false, true, false))).toBeNull();
    expect(publicSignOffBy(signOff(false, false, true))).toBeNull();
  });

  it('an actor under 18 never signs off, not even an adult author’s post', () => {
    expect(publicSignOffBy(signOff(true, false, false))).toBeNull();
    expect(publicSignOffBy(signOff(true, false, true))).toBeNull();
    expect(resolvePublicMirror(true, 'published', signOff(true, false, true), NOW)).toEqual({
      requested: true,
      approvedBy: null,
      approvedAt: null,
    });
  });

  it('only published posts carry a sign-off', () => {
    expect(resolvePublicMirror(false, 'published', signOff(true, true, true), NOW)).toEqual({
      requested: false,
      approvedBy: null,
      approvedAt: null,
    });
    expect(resolvePublicMirror(true, 'draft', signOff(true, true, true), NOW)).toEqual({
      requested: true,
      approvedBy: null,
      approvedAt: null,
    });
    expect(resolvePublicMirror(true, 'published', signOff(true, true, true), NOW)).toEqual({
      requested: true,
      approvedBy: 'u-actor',
      approvedAt: NOW.toISOString(),
    });
  });

  it('states: off, waiting for an adult, approved; on the public site only when published', () => {
    const requested = { requested: true, approvedBy: null, approvedAt: null };
    const approved = { requested: true, approvedBy: 'u-a', approvedAt: NOW.toISOString() };
    expect(publicMirrorState(post())).toBe('off');
    expect(publicMirrorState(post({ publicMirror: requested }))).toBe('awaiting_adult');
    expect(publicMirrorState(post({ publicMirror: approved }))).toBe('approved');
    expect(isOnPublicSite(post({ status: 'published', publicMirror: approved }))).toBe(true);
    expect(isOnPublicSite(post({ status: 'archived', publicMirror: approved }))).toBe(false);
  });

  it('publishing records the given approver; leaving "published" drops the sign-off', () => {
    const requested = { requested: true, approvedBy: null, approvedAt: null };
    const published = applyAnnouncementTransition(
      post({ status: 'submitted', publicMirror: requested }),
      'publish',
      { actorId: 'u-advisor', now: NOW, publicApproverId: 'u-advisor' },
    );
    expect(published.ok && published.post.publicMirror.approvedBy).toBe('u-advisor');
    const waiting = applyAnnouncementTransition(
      post({ status: 'draft', publicMirror: requested }),
      'publish',
      { actorId: 'u-s01', now: NOW, publicApproverId: null },
    );
    expect(waiting.ok && waiting.post.publicMirror.approvedBy).toBeNull();
    const notRequested = applyAnnouncementTransition(post({ status: 'draft' }), 'publish', {
      actorId: 'u-advisor',
      now: NOW,
      publicApproverId: 'u-advisor',
    });
    expect(notRequested.ok && notRequested.post.publicMirror.approvedBy).toBeNull();

    const approved = { requested: true, approvedBy: 'u-a', approvedAt: NOW.toISOString() };
    const restored = applyAnnouncementTransition(
      post({ status: 'archived', publicMirror: approved }),
      'restore',
      { actorId: 'u-advisor', now: NOW },
    );
    expect(restored.ok && restored.post.publicMirror).toEqual(requested);
  });
});

describe('isManagedPost', () => {
  const base = (overrides: Partial<Announcement>): Announcement =>
    ({
      id: 'p',
      status: 'published',
      audience: { scope: 'chapter', chapterIds: ['ch-1'], visibility: 'all_members' },
      chapterId: 'ch-1',
      authorId: 'someone-else',
      ...overrides,
    }) as Announcement;

  it('always includes their own posts, whatever their status', () => {
    for (const status of ['draft', 'submitted', 'published', 'archived'] as const) {
      expect(
        isManagedPost(S.active_member, base({ status, authorId: S.active_member.userId })),
      ).toBe(true);
    }
  });

  it('hides published posts of others from a plain member', () => {
    expect(isManagedPost(S.active_member, base({}))).toBe(false);
    expect(isManagedPost(S.active_member, base({ status: 'draft' }))).toBe(false);
  });

  it('includes what a reviewer may act on', () => {
    expect(isManagedPost(S.chapter_chairman, base({ status: 'submitted' }))).toBe(true);
    expect(isManagedPost(S.chapter_chairman, base({ status: 'published' }))).toBe(true);
  });

  it('does not list a post of another chapter for a chapter officer', () => {
    const other = base({
      status: 'draft',
      audience: { scope: 'chapter', chapterIds: ['ch-2'], visibility: 'all_members' },
      chapterId: 'ch-2',
    });
    expect(isManagedPost(S.chapter_secretary, other)).toBe(false);
  });
});
