import { describe, expect, it } from 'vitest';

import { useCurrentMember } from '@/data/hooks';
import { setMockConsentVersions } from '@/data/mock/services/consents';
import { renderWithProviders, screen } from '@/test';

import { ConsentsCard } from './ConsentsCard';

function Card() {
  const { data } = useCurrentMember();
  return data ? <ConsentsCard member={data} /> : null;
}

describe('ConsentsCard', () => {
  it('lists the accepted versions and offers nothing when they are current', async () => {
    renderWithProviders(<Card />, { persona: 'active_member' });
    expect(await screen.findAllByText(/Version 2027-01/)).not.toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('link', { name: 'Review the new version' })).not.toBeInTheDocument();
  });

  it('says a newer version is available and links to the accept page', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    renderWithProviders(<Card />, { persona: 'active_member' });
    expect(await screen.findByText('A newer version is available')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review the new version' })).toHaveAttribute(
      'href',
      '/accept-terms?next=%2Fprofile%23consents',
    );
  });
});
