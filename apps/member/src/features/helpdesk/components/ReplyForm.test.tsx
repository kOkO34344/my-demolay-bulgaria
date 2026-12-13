import { describe, expect, it } from 'vitest';

import { createMockHelpdeskRepository } from '@/data/mock/repositories/helpdeskRepository';
import { signInAs } from '@/data/mock/testing';
import { renderWithProviders, screen, waitFor } from '@/test';

import { ReplyForm } from './ReplyForm';

const repo = createMockHelpdeskRepository();

describe('ReplyForm', () => {
  it('offers a staff reply form on someone else open ticket and clears it after sending', async () => {
    signInAs('sysadmin');
    const ticket = await repo.get('tk-treasurer-event');
    const { user } = renderWithProviders(<ReplyForm ticket={ticket} />, { persona: 'sysadmin' });
    const box = screen.getByRole('textbox', { name: 'Reply as the helpdesk' });
    expect(screen.getByText('0 of 2000 characters')).toBeInTheDocument();
    await user.type(box, 'Hi');
    expect(screen.getByText('2 of 2000 characters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(box).toHaveValue(''));
    expect((await repo.get('tk-treasurer-event')).status).toBe('answered');
  });

  it('explains instead of offering a form on a closed ticket', async () => {
    signInAs('sysadmin');
    const ticket = await repo.get('tk-officer-export');
    renderWithProviders(<ReplyForm ticket={ticket} />, { persona: 'sysadmin' });
    expect(screen.getByText(/This ticket is closed/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows the field error for an empty reply', async () => {
    signInAs('active_member');
    const ticket = await repo.get('tk-member-login');
    const { user } = renderWithProviders(<ReplyForm ticket={ticket} />);
    await user.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
  });
});
