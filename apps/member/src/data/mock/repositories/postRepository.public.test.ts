import { describe, expect, it } from 'vitest';

import { ForbiddenError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import type { AnnouncementInput, PostPhoto } from '@/domain';

import { SEED_IDS } from '../seed';
import { auditEntries, notificationsOf, signInAs, signInAsUser } from '../testing';

import { createMockPostRepository } from './postRepository';

/**
 * Europe audience, photos and the public news page (docs/BRIEF.md: nothing published by a member
 * under 18 reaches the public site without an adult approving it). Demo ages: u-member 17,
 * u-officer 19, u-s01 (Master Councillor, publishes without approving) 18, u-s02 17,
 * u-advisor (Chapter Chairman, approves) adult.
 */

const posts = createMockPostRepository();
const P = SEED_IDS.posts;

const COMPLETE: AnnouncementInput['translations'] = {
  en: { title: 'Park clean-up', summary: 'Saturday morning.', body: 'Gloves provided.' },
  bg: { title: 'Почистване на парка', summary: 'В събота сутрин.', body: 'Ръкавици има.' },
};

const PHOTO: PostPhoto = {
  id: 'photo-test',
  src: '/images/vitosha-from-sofia.jpg',
  width: 1920,
  height: 1082,
  alt: { en: 'Vitosha behind Sofia', bg: 'Витоша зад София' },
};

const input = (overrides: Partial<AnnouncementInput> = {}): AnnouncementInput => ({
  translations: COMPLETE,
  audience: { scope: 'chapter', chapterIds: ['ch-1'], visibility: 'all_members' },
  pinned: false,
  attachments: [],
  relatedIds: [],
  photos: [],
  publicMirror: false,
  ...overrides,
});

describe('posts — Europe audience', () => {
  it('national publishers address Europe; members read it under its own feed filter', async () => {
    signInAs('national_coordinator');
    const draft = await posts.create(
      input({ audience: { scope: 'europe', chapterIds: ['ch-1'], visibility: 'all_members' } }),
    );
    expect(draft.audience).toEqual({ scope: 'europe', chapterIds: [], visibility: 'all_members' });
    expect(draft.chapterId).toBeNull();
    await posts.publish(draft.id);

    signInAs('active_member');
    const europe = (await posts.list({ feed: 'europe' })).map((p) => p.id);
    expect(europe).toEqual(expect.arrayContaining([draft.id, P.europe]));
    expect((await posts.list({ feed: 'national' })).map((p) => p.id)).not.toContain(draft.id);
    expect((await posts.list()).map((p) => p.id)).toContain(draft.id);
    // Parents read the whole feed too.
    signInAs('parent');
    expect((await posts.list({ feed: 'europe' })).map((p) => p.id)).toContain(P.europe);
  });

  it('chapter officers cannot address Europe', async () => {
    signInAs('chapter_chairman');
    await expect(
      posts.create(
        input({ audience: { scope: 'europe', chapterIds: [], visibility: 'all_members' } }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('posts — photos', () => {
  it('stores photos; a draft may leave descriptions empty, submitting may not', async () => {
    signInAs('chapter_secretary');
    const photo = { ...PHOTO, alt: { en: 'Vitosha', bg: '' } };
    const draft = await posts.create(input({ photos: [photo] }));
    expect(draft.photos).toEqual([photo]);
    await expect(posts.submit(draft.id)).rejects.toMatchObject({
      fieldErrors: { 'photos.0.alt.bg': 'messages.validation.photoDescriptionRequired' },
    });
    await posts.update(draft.id, input({ photos: [PHOTO] }));
    await expect(posts.submit(draft.id)).resolves.toMatchObject({ status: 'submitted' });
  });

  it('rejects photo sources that are not images and more than six photos', async () => {
    signInAs('chapter_secretary');
    await expect(
      posts.create(input({ photos: [{ ...PHOTO, src: 'javascript:alert(1)' }] })),
    ).rejects.toMatchObject({
      fieldErrors: { 'photos.0.src': 'messages.validation.photoInvalid' },
    });
    await expect(
      posts.create(
        input({ photos: Array.from({ length: 7 }, (_, i) => ({ ...PHOTO, id: `p-${i}` })) }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('posts — public news page', () => {
  it('leadership-only posts cannot go public', async () => {
    signInAs('chapter_secretary');
    await expect(
      posts.create(
        input({
          publicMirror: true,
          audience: { scope: 'chapter', chapterIds: ['ch-1'], visibility: 'leadership' },
        }),
      ),
    ).rejects.toMatchObject({
      fieldErrors: { publicMirror: 'messages.validation.publicNeedsAllMembers' },
    });
  });

  it('an adult author’s post goes public when it is published', async () => {
    signInAs('chapter_secretary');
    const draft = await posts.create(input({ publicMirror: true }));
    expect(draft.publicState).toBe('awaiting_adult');
    await posts.submit(draft.id);
    signInAs('chapter_chairman');
    const published = await posts.publish(draft.id);
    expect(published.publicState).toBe('approved');
    expect(published.publicMirror.approvedBy).toBe('u-advisor');
    expect(published.publicApprover?.id).toBe('u-advisor');
  });

  it('a minor’s post published by an adult approver is signed off at once', async () => {
    signInAs('active_member', 'chapter_secretary'); // 17, acting as Chapter Secretary
    const draft = await posts.create(input({ publicMirror: true }));
    await posts.submit(draft.id);
    signInAs('chapter_chairman');
    expect((await posts.publish(draft.id)).publicState).toBe('approved');
  });

  it('a minor’s post published by a non-approver waits for an adult, who is notified', async () => {
    signInAs('active_member', 'chapter_secretary');
    const draft = await posts.create(input({ publicMirror: true }));
    signInAsUser('u-s01'); // Master Councillor: publishes chapter posts, does not approve
    const published = await posts.publish(draft.id);
    expect(published).toMatchObject({ status: 'published', publicState: 'awaiting_adult' });
    expect(published.canApprovePublic).toBe(false);
    // Besides the usual "new post" notice, the chapter's adult approver is asked to sign it off.
    const signOff = notificationsOf('u-advisor').filter(
      (n) =>
        n.title.kind === 'key' &&
        n.title.key === 'messages.notifications.postPublicSignOff.title' &&
        n.link?.entityId === draft.id,
    );
    expect(signOff).toHaveLength(1);
    expect(signOff[0]).toMatchObject({
      category: 'approvals',
      link: { to: `/content/${draft.id}/edit` },
    });
    // The author (a minor) is not an approver and gets no sign-off request.
    expect(
      notificationsOf('u-member').some(
        (n) =>
          n.link?.entityId === draft.id &&
          n.title.kind === 'key' &&
          n.title.key === 'messages.notifications.postPublicSignOff.title',
      ),
    ).toBe(false);
  });

  it('the adult approver signs the seeded post off; it shows in their review queue', async () => {
    signInAs('chapter_chairman');
    const queue = await posts.listManaged({ awaitingMyReview: true });
    const waiting = queue.find((p) => p.id === P.publicAwaitingAdult);
    expect(waiting).toMatchObject({ publicState: 'awaiting_adult', canApprovePublic: true });

    const approved = await posts.approvePublic(P.publicAwaitingAdult);
    expect(approved).toMatchObject({ publicState: 'approved', canApprovePublic: false });
    expect(approved.publicMirror.approvedBy).toBe('u-advisor');
    expect(auditEntries('post.public_approved', P.publicAwaitingAdult)).toHaveLength(1);
    expect(notificationsOf('u-s02')[0]).toMatchObject({
      title: { kind: 'key', key: 'messages.notifications.postPublicApproved.title' },
    });
    expect((await posts.listManaged({ awaitingMyReview: true })).map((p) => p.id)).not.toContain(
      P.publicAwaitingAdult,
    );
    await expect(posts.approvePublic(P.publicAwaitingAdult)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a minor holding the approver role cannot sign off', async () => {
    signInAs('active_member', 'chapter_chairman'); // 17, acting as Chapter Chairman
    const view = await posts.get(P.publicAwaitingAdult);
    expect(view.canApprovePublic).toBe(false);
    await expect(posts.approvePublic(P.publicAwaitingAdult)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('members without approval rights never see the sign-off as available', async () => {
    signInAs('chapter_secretary');
    expect((await posts.get(P.publicAwaitingAdult)).canApprovePublic).toBe(false);
    await expect(posts.approvePublic(P.publicAwaitingAdult)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('changing what the public page shows needs a fresh sign-off; other changes keep it', async () => {
    signInAs('chapter_chairman');
    await posts.approvePublic(P.publicAwaitingAdult);
    const stored = db.require('announcements', P.publicAwaitingAdult);
    const same = {
      translations: stored.translations,
      audience: stored.audience,
      pinned: stored.pinned,
      attachments: stored.attachments,
      relatedIds: stored.relatedIds,
      photos: stored.photos,
      publicMirror: true,
    };

    // The Master Councillor (adult, not an approver) edits the text of a minor's post.
    signInAsUser('u-s01');
    const edited = await posts.update(P.publicAwaitingAdult, {
      ...same,
      translations: {
        ...stored.translations,
        en: { ...stored.translations.en!, summary: 'Changed summary.' },
      },
    });
    expect(edited.publicState).toBe('awaiting_adult');

    // Photos never go public, so changing them keeps whatever sign-off there is.
    signInAs('chapter_chairman');
    await posts.approvePublic(P.publicAwaitingAdult);
    signInAsUser('u-s01');
    const rephotographed = await posts.update(P.publicAwaitingAdult, {
      ...same,
      translations: db.require('announcements', P.publicAwaitingAdult).translations,
      photos: [],
    });
    expect(rephotographed.publicState).toBe('approved');
  });

  it('archiving and restoring drops the sign-off', async () => {
    signInAs('chapter_chairman');
    await posts.archive(P.publicApproved);
    const restored = await posts.restore(P.publicApproved);
    expect(restored).toMatchObject({ status: 'draft', publicState: 'awaiting_adult' });
    expect(restored.publicMirror).toMatchObject({ requested: true, approvedBy: null });
  });
});
