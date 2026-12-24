import { describe, expect, it, vi } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { myRecordOf } from '@/data/mock/services/people';
import { db } from '@/data/store';
import { renderWithProviders, screen } from '@/test';

import { bindPerson } from '../welcomeTesting';
import { ConfirmData } from './ConfirmData';

function record() {
  const id = bindPerson(DEMO_USER_IDS.chapter_secretary);
  return myRecordOf(db.require('personRecords', id, 'person'));
}

describe('ConfirmData', () => {
  it('shows the data on file and confirms with one press', async () => {
    const onDone = vi.fn();
    const { user } = renderWithProviders(<ConfirmData record={record()} onDone={onDone} />, {
      persona: 'chapter_secretary',
    });
    expect(screen.getByText('Name (Bulgarian)')).toBeInTheDocument();
    expect(screen.getByText('DeMolay ID')).toBeInTheDocument();
    expect(screen.getByText('+359 000 000 111')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, this is correct' }));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('limits the note to 500 characters', async () => {
    const { user } = renderWithProviders(<ConfirmData record={record()} onDone={vi.fn()} />, {
      persona: 'chapter_secretary',
    });
    await user.click(screen.getByRole('button', { name: 'Something is wrong' }));
    expect(screen.getByRole('textbox', { name: /What should be corrected/ })).toHaveAttribute(
      'maxlength',
      '500',
    );
  });
});
