import { describe, expect, it } from 'vitest';

import { axeViolations, renderWithProviders, screen } from '@/test';

import { AccountInfoCard } from './AccountInfoCard';

describe('AccountInfoCard', () => {
  it.each([
    ['en', 'Not recorded'],
    ['bg', 'Не е записан'],
  ] as const)('says the last sign-in is not recorded when it is null (%s)', async (lang, text) => {
    const probe = renderWithProviders(<div />, { persona: 'active_member', lang });
    const member = probe.session!.member;
    probe.unmount();
    const { container } = renderWithProviders(
      <AccountInfoCard member={{ ...member, account: { ...member.account, lastLoginAt: null } }} />,
      { persona: 'active_member', lang },
    );
    expect(screen.getByText(text)).toBeVisible();
    expect(screen.queryByText(/^(Never|Никога)$/)).not.toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });
});
