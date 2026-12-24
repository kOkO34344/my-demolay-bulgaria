import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { ConflictError } from '@/data/errors';
import {
  useAuditLog,
  useCreateImport,
  useEuropeCoordinatorEmail,
  useEvent,
  useEvents,
  useIntegrationStatus,
  useManagedPosts,
  usePublishPost,
  useRsvp,
  useSyncJobs,
  useTranslationTasks,
  useUpdateTranslation,
} from '@/data/hooks';
import { createTestQueryClient } from '@/test/render';

import { SEED_IDS } from './seed';
import { setMockEuropeCoordinatorEmail, signInAs } from './testing';

/**
 * Hook-level integration: TanStack Query hooks → registry → mock repositories → session store.
 * Verifies that mutations invalidate what the UI shows and that sync progress is visible to polling.
 */

function setup(): { client: QueryClient; wrapper: (props: { children: ReactNode }) => ReactNode } {
  const client = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

afterEach(() => {});

describe('data hooks with the mock backend', () => {
  it('RSVP updates the event detail and the events list', async () => {
    signInAs('active_member');
    const { wrapper } = setup();
    const eventId = SEED_IDS.events.memberCanRsvp;
    const { result } = renderHook(
      () => ({
        event: useEvent(eventId),
        list: useEvents({ when: 'upcoming' }),
        rsvp: useRsvp(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.event.data?.myRsvp).toBeNull());
    const goingBefore = result.current.event.data?.totals.going ?? 0;
    act(() => result.current.rsvp.mutate({ eventId, status: 'going' }));
    await waitFor(() => expect(result.current.event.data?.totals.going).toBe(goingBefore + 1));
    expect(result.current.event.data?.myRsvp).toBe('going');
    await waitFor(() =>
      expect(result.current.list.data?.find((e) => e.id === eventId)?.myRsvp).toBe('going'),
    );
  });

  it('a rejected RSVP rolls back the optimistic update and surfaces the typed error', async () => {
    signInAs('active_member');
    const { wrapper } = setup();
    const eventId = SEED_IDS.events.full;
    const { result } = renderHook(() => ({ event: useEvent(eventId), rsvp: useRsvp() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.event.data).toBeDefined());
    act(() => result.current.rsvp.mutate({ eventId, status: 'going' }));
    await waitFor(() => expect(result.current.rsvp.isError).toBe(true));
    expect(result.current.rsvp.error).toBeInstanceOf(ConflictError);
    expect((result.current.rsvp.error as ConflictError).reasonKey).toBe(
      'messages.errors.eventFull',
    );
    expect(result.current.event.data?.myRsvp).toBeNull();
  });

  it('publishing a submission refreshes the management list', async () => {
    signInAs('chapter_chairman');
    const { wrapper } = setup();
    const postId = SEED_IDS.posts.advisorCanPublish;
    const { result } = renderHook(
      () => ({ submitted: useManagedPosts({ status: 'submitted' }), publish: usePublishPost() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.submitted.data?.map((p) => p.id)).toContain(postId));
    act(() => result.current.publish.mutate(postId));
    await waitFor(() =>
      expect(result.current.submitted.data?.map((p) => p.id)).not.toContain(postId),
    );
  });

  it('translation edits refresh the translation queue', async () => {
    signInAs('chapter_secretary');
    const { wrapper } = setup();
    const entityId = SEED_IDS.posts.officerDraft;
    const { result } = renderHook(
      () => ({
        missing: useTranslationTasks({ state: 'missing' }),
        update: useUpdateTranslation(),
      }),
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.missing.data?.items.map((t) => t.entityId)).toContain(entityId),
    );
    act(() =>
      result.current.update.mutate({
        entityType: 'announcement',
        entityId,
        locale: 'bg',
        fields: { title: 'Базар', summary: 'Помощ в събота.', body: 'Подробности на срещата.' },
      }),
    );
    await waitFor(() =>
      expect(result.current.missing.data?.items.map((t) => t.entityId)).not.toContain(entityId),
    );
  });

  it('a registry import mutation refreshes the import history, the status and the audit log', async () => {
    signInAs('sysadmin');
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({
        jobs: useSyncJobs(),
        status: useIntegrationStatus(),
        audit: useAuditLog(),
        create: useCreateImport(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.jobs.data).toBeDefined());
    await waitFor(() => expect(result.current.audit.data).toBeDefined());
    const before = result.current.jobs.data?.length ?? 0;
    act(() =>
      result.current.create.mutate({ filename: 'a.csv', sha256: 'a'.repeat(64), rowCount: 1 }),
    );
    await waitFor(() => expect(result.current.jobs.data?.length).toBe(before + 1));
    await waitFor(() => expect(result.current.status.data?.lastImportStatus).toBe('staging'));
    // The audit list is a page of 25 and already full, so the newest entry shows the refresh.
    await waitFor(() => expect(result.current.audit.data?.items[0]?.action).toBe('sync.started'));
  });
  it('the Europe coordinator setting reads as an address, or null while it is empty (M2g.6)', async () => {
    signInAs('active_member');
    const first = renderHook(() => useEuropeCoordinatorEmail(), { wrapper: setup().wrapper });
    await waitFor(() => expect(first.result.current.data).toBe('europe.coordinator@example.org'));
    setMockEuropeCoordinatorEmail('  ');
    const second = renderHook(() => useEuropeCoordinatorEmail(), { wrapper: setup().wrapper });
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
    expect(second.result.current.data).toBeNull();
  });
});
