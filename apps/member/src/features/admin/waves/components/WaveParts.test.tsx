import { describe, expect, it, vi } from 'vitest';

import type { RolloutWave, WavePreview as Counts, WaveSendResult } from '@/domain/types/people';
import { renderWithProviders, screen, within } from '@/test';

import { SendResult } from './SendResult';
import { WaveCard } from './WaveCard';
import { WavePreview } from './WavePreview';

const wave = (status: RolloutWave['status']): RolloutWave => ({
  wave: 1,
  label: { en: 'Advisors', bg: 'Съветници' },
  opensOn: '2027-01-10',
  status,
  openedAt: null,
  people: 10,
});
const counts: Counts = {
  wave: 1,
  inWave: 10,
  eligible: 5,
  withoutEmail: 2,
  alreadyInvited: 1,
  alreadyClaimed: 2,
  minorsAmongEligible: 1,
  remindable: 1,
  perChapter: [{ chapterId: 'ch-1', eligible: 5 }],
};
const noop = () => undefined;

describe('WaveCard', () => {
  it('derives waiting from the counts and offers actions by status', async () => {
    const first = renderWithProviders(
      <WaveCard
        wave={wave('planned')}
        counts={counts}
        selected={false}
        onPreview={noop}
        onOpen={noop}
        onRemind={noop}
        onClose={noop}
      />,
      { persona: 'sysadmin' },
    );
    expect(await screen.findByRole('button', { name: 'Open wave 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close wave 1' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-count="waiting"]')?.textContent).toBe('7');
    first.unmount();
    renderWithProviders(
      <WaveCard
        wave={wave('open')}
        counts={counts}
        selected
        onPreview={noop}
        onOpen={noop}
        onRemind={noop}
        onClose={noop}
      />,
      { persona: 'sysadmin' },
    );
    expect(await screen.findByRole('button', { name: 'Close wave 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview wave 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('closed: no open, remind or close', async () => {
    renderWithProviders(
      <WaveCard
        wave={wave('closed')}
        counts={counts}
        selected={false}
        onPreview={noop}
        onOpen={noop}
        onRemind={noop}
        onClose={noop}
      />,
      { persona: 'sysadmin' },
    );
    expect(await screen.findByText(/This wave is closed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open wave 1' })).not.toBeInTheDocument();
  });

  it('shows no actions without wave.manage', async () => {
    renderWithProviders(
      <WaveCard
        wave={wave('open')}
        counts={counts}
        selected={false}
        onPreview={noop}
        onOpen={noop}
        onRemind={noop}
        onClose={noop}
      />,
      { persona: 'national_coordinator' },
    );
    await screen.findByRole('article');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('WavePreview', () => {
  it('shows only numbers and points to People for the missing emails', async () => {
    renderWithProviders(<WavePreview counts={counts} previousWave={null} />, {
      persona: 'sysadmin',
    });
    expect(document.querySelector('[data-count="withoutEmail"]')?.textContent).toBe('2');
    expect(screen.getByRole('link', { name: 'Open People without an email' })).toHaveAttribute(
      'href',
      '/admin/people?view=noEmail&wave=1',
    );
  });
});

describe('SendResult', () => {
  const base: WaveSendResult = { wave: 1, sent: 2, skipped: 1, delivery: 'simulated' };
  it('lists demo links only for simulated delivery', () => {
    const links = [{ personId: 'p', invitationId: 'i1', link: '/invite/x' }];
    const first = renderWithProviders(
      <SendResult result={{ ...base, links }} onDismiss={vi.fn()} />,
    );
    expect(
      within(document.querySelector<HTMLElement>('[data-wave-result]')!).getAllByRole('link'),
    ).toHaveLength(1);
    first.unmount();
    renderWithProviders(
      <SendResult result={{ ...base, delivery: 'email', links }} onDismiss={vi.fn()} />,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('2 links sent.')).toBeInTheDocument();
  });
});
