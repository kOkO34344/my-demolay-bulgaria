import { describe, expect, it, vi } from 'vitest';

import { myRecordOf } from '@/data/mock/services/people';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { renderWithProviders, screen } from '@/test';

import { bindPerson } from '../welcomeTesting';
import { MissingFields } from './MissingFields';

function renderFields(options: Parameters<typeof bindPerson>[1], onDone = vi.fn()) {
  const id = bindPerson(DEMO_USER_IDS.chapter_secretary, options);
  const record = myRecordOf(db.require('personRecords', id, 'person'));
  return {
    onDone,
    ...renderWithProviders(<MissingFields record={record} onDone={onDone} />, {
      persona: 'chapter_secretary',
    }),
  };
}

describe('MissingFields', () => {
  it('asks only for what is missing', () => {
    renderFields({ phone: null });
    expect(screen.getByLabelText(/Phone number/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Date of birth/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Street address/)).not.toBeInTheDocument();
  });

  it('asks for the address and focuses the first empty field', async () => {
    const { user, onDone } = renderFields({ address: null });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByLabelText(/Street address/)).toHaveFocus();
    expect(onDone).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Street address/), 'ul. Primerna 5');
    await user.type(screen.getByLabelText(/City or town/), 'Exampleville');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(
      db.require('members', DEMO_USER_IDS.chapter_secretary, 'member').private.address,
    ).toContain('Primerna 5');
  });

  it('does not offer a birth date that is already on file', () => {
    renderFields({ phone: null });
    expect(screen.queryByLabelText(/Date of birth/)).not.toBeInTheDocument();
  });
});
