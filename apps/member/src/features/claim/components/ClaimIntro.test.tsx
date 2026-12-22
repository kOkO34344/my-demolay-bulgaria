import { describe, expect, it } from 'vitest';

import type { InvitationPreview } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { ClaimIntro } from './ClaimIntro';

const preview: InvitationPreview = {
  valid: true,
  chapterName: { en: 'Sveta Sofia Chapter', bg: 'Обител Света София' },
  memberType: 'active',
  inviterName: { en: 'Sysadmin', bg: 'Сисадмин' },
  expiresAt: '2027-01-20T18:00:00.000Z',
  emailHint: 'a***@example.org',
  kind: 'claim',
  needsBirthDate: false,
  isMinor: false,
  underParentConsentAge: false,
  requiresParentEmail: false,
  firstName: 'Asen',
};

describe('ClaimIntro', () => {
  it('shows the first name, the chapter and the member type, and nothing missing for a full record', () => {
    renderWithProviders(<ClaimIntro preview={preview} minor={false} />, { persona: null });
    expect(screen.getByText(/Hello, Asen/)).toBeInTheDocument();
    expect(screen.getByText('Sveta Sofia Chapter')).toBeInTheDocument();
    expect(screen.getByText('Active member')).toBeInTheDocument();
    expect(screen.queryByText('We still need from you:')).not.toBeInTheDocument();
    expect(screen.queryByText(/under 18/)).not.toBeInTheDocument();
  });

  it('lists only what is missing', () => {
    renderWithProviders(
      <ClaimIntro preview={{ ...preview, needsBirthDate: true }} minor={false} />,
      { persona: null },
    );
    expect(screen.getByText('your date of birth')).toBeInTheDocument();
    expect(screen.queryByText("your parent's email address")).not.toBeInTheDocument();
  });

  it('explains in plain words what happens to a minor', () => {
    renderWithProviders(
      <ClaimIntro preview={{ ...preview, isMinor: true, requiresParentEmail: true }} minor />,
      { persona: null },
    );
    expect(screen.getByText("your parent's email address")).toBeInTheDocument();
    expect(
      screen.getByText(
        /a parent will get an email from us and an administrator will check both accounts/,
      ),
    ).toBeInTheDocument();
  });

  it('has no axe violations in either language', async () => {
    for (const lang of ['en', 'bg'] as const) {
      const { container, unmount } = renderWithProviders(
        <ClaimIntro
          preview={{ ...preview, needsBirthDate: true, requiresParentEmail: true }}
          minor
        />,
        { persona: null, lang },
      );
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      unmount();
    }
  });
});
