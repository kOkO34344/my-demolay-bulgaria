import { describe, expect, it, vi } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { renderWithProviders, screen, waitFor } from '@/test';

import { EnrichmentStep } from './EnrichmentStep';

const LONG = 'I enjoy hiking, reading about history and helping to organise chapter events.';

function renderStep(onDone = vi.fn(), onLater = vi.fn()) {
  return {
    onDone,
    onLater,
    ...renderWithProviders(<EnrichmentStep onDone={onDone} onLater={onLater} />, {
      persona: 'chapter_secretary',
    }),
  };
}

describe('EnrichmentStep', () => {
  it('has four free-text questions, no suggestion list and the admin-only sentence', async () => {
    renderStep();
    expect(await screen.findAllByRole('textbox')).toHaveLength(4);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(document.querySelector('datalist')).toBeNull();
    expect(screen.getByText('Only administrators see this.')).toBeInTheDocument();
  });

  it('needs at least one answer and focuses the first field', async () => {
    const { user, onDone } = renderStep();
    await screen.findAllByRole('textbox');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(screen.getAllByRole('textbox')[0]).toHaveFocus();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('refuses an answer shorter than 50 characters', async () => {
    const { user } = renderStep();
    const [first] = await screen.findAllByRole('textbox');
    await user.type(first!, 'too short');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Use at least 50 characters.')).toBeInTheDocument();
    expect(first).toHaveFocus();
  });

  it('stores the answers and the social accounts', async () => {
    const { user, onDone } = renderStep();
    const [first] = await screen.findAllByRole('textbox');
    await user.type(first!, LONG);
    await user.click(screen.getByRole('button', { name: 'Add an account' }));
    await user.type(screen.getByLabelText('Network'), 'Example');
    await user.type(screen.getByLabelText('Account or handle'), '@example.member');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    const row = db.get('memberEnrichment', DEMO_USER_IDS.chapter_secretary);
    expect(row?.interestsText).toBe(LONG);
    expect(row?.socialMedia).toEqual([{ network: 'Example', handle: '@example.member' }]);
    expect(row?.completedAt).toBeTruthy();
  });

  it('allows at most six accounts', async () => {
    const { user } = renderStep();
    await screen.findAllByRole('textbox');
    for (let i = 0; i < 6; i += 1)
      await user.click(screen.getByRole('button', { name: 'Add an account' }));
    expect(screen.queryByRole('button', { name: 'Add an account' })).not.toBeInTheDocument();
  });

  it('can be skipped', async () => {
    const { user, onLater } = renderStep();
    await screen.findAllByRole('textbox');
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(onLater).toHaveBeenCalledOnce());
    expect(db.get('memberEnrichment', DEMO_USER_IDS.chapter_secretary)?.skippedAt).toBeTruthy();
  });
});
