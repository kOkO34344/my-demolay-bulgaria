import { describe, expect, it } from 'vitest';

import { NATIONAL_SCOPE, chapterScope } from '@/auth/scope';
import { auditEntries } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { Role } from '@/domain';
import {
  axeViolations,
  fireEvent,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import PeoplePage from './PeoplePage';

const NATIONAL_ROLE = (role: Role) => ({ roles: [{ role, scope: NATIONAL_SCOPE }] });

function renderPage(
  options: {
    grants?: Parameters<typeof renderWithProviders>[1] extends infer O ? O : never;
    route?: string;
    lang?: 'en' | 'bg';
  } = {},
) {
  const { route = '/admin/people', lang = 'en', grants } = options;
  return renderWithProviders(<PeoplePage />, {
    route,
    path: '/admin/people',
    persona: 'sysadmin',
    lang,
    ...(grants ?? {}),
  });
}

const people = () => db.list('personRecords');
const claimedPerson = () =>
  people().find((p) => p.claimedUserId && db.get('members', p.claimedUserId))!;

describe('PeoplePage list', () => {
  it('pages by 25 and announces the result count in a live region', async () => {
    renderPage();
    await screen.findByRole('table');
    const total = people().length;
    expect(total).toBeGreaterThan(25);
    expect(await screen.findByRole('status', { name: '' })).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('status')
          .map((s) => s.textContent)
          .join(' '),
      ).toContain(`${total} people found`),
    );
    expect(screen.getAllByRole('row')).toHaveLength(26);
  });

  it('shows National for a person whose chapter is the at-large placeholder', async () => {
    renderPage({ route: '/admin/people?type=advisor&page=1' });
    await screen.findByRole('table');
    const atLarge = people().find((p) => db.get('chapters', p.chapterId)?.kind === 'at_large');
    expect(atLarge).toBeDefined();
    await waitFor(() => expect(screen.getAllByText('National').length).toBeGreaterThan(0));
  });

  it('filters to the people with no email', async () => {
    renderPage({ route: '/admin/people?view=noEmail' });
    await screen.findByRole('table');
    const expected = people().filter((p) => !p.email && !p.claimedUserId).length;
    expect(expected).toBeGreaterThan(0);
    const buttons = await screen.findAllByRole('button', { name: /^Add email for / });
    expect(buttons.length).toBeGreaterThan(0);
  });
});

describe('PeoplePage permissions', () => {
  it('shows the permission-denied state without person.read', () => {
    renderPage({ grants: { persona: null, grants: NATIONAL_ROLE('nat_treas') } });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('denies the chapter chairman', () => {
    renderWithProviders(<PeoplePage />, {
      route: '/admin/people',
      path: '/admin/people',
      grants: {
        base: 'chapter_chairman',
        roles: [{ role: 'ch_chairman', scope: chapterScope('ch-1') }],
      },
    });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });
});

describe('PeoplePage drawer', () => {
  it('opens the drawer from a row, audits one read and never shows restricted values to the National Secretary', async () => {
    const target = claimedPerson();
    const restricted = db.get('personRestricted', target.id);
    renderWithProviders(<PeoplePage />, {
      route: `/admin/people?person=${target.id}`,
      path: '/admin/people',
      grants: NATIONAL_ROLE('nat_sec'),
    });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Contacts');
    expect(auditEntries('person.viewed', target.id)).toHaveLength(1);
    expect(within(dialog).queryByText('Restricted data')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /restricted/i })).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Onboarding answers')).not.toBeInTheDocument();
    if (restricted?.employerName) {
      expect(dialog.textContent).not.toContain(restricted.employerName);
    }
    expect(auditEntries('person.restricted_viewed')).toHaveLength(0);
  });

  it('shows a badge for each first sign-in question still open, and none otherwise', async () => {
    const target = people().find((p) => !p.claimedUserId)!;
    db.upsert('personRecords', { ...target, needsChapter: true, needsBirthDateConfirm: true });
    const first = renderWithProviders(<PeoplePage />, {
      route: `/admin/people?person=${target.id}`,
      path: '/admin/people',
      grants: NATIONAL_ROLE('nat_sec'),
    });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Asks for a chapter at first sign-in')).toBeVisible();
    expect(
      within(dialog).getByText('Asks to confirm the birth date at first sign-in'),
    ).toBeVisible();
    first.unmount();
    db.upsert('personRecords', { ...target, needsChapter: false, needsBirthDateConfirm: false });
    renderWithProviders(<PeoplePage />, {
      route: `/admin/people?person=${target.id}`,
      path: '/admin/people',
      grants: NATIONAL_ROLE('nat_sec'),
    });
    const again = await screen.findByRole('dialog');
    await within(again).findByText('Contacts');
    expect(within(again).queryByText(/at first sign-in/)).not.toBeInTheDocument();
  });

  it('loads restricted data only on a press and writes exactly one audit entry', async () => {
    const target = claimedPerson();
    const { user } = renderWithProviders(<PeoplePage />, {
      route: `/admin/people?person=${target.id}`,
      path: '/admin/people',
      grants: NATIONAL_ROLE('exec_director'),
    });
    const dialog = await screen.findByRole('dialog');
    const show = await within(dialog).findByRole('button', { name: 'Show restricted data' });
    expect(within(dialog).getAllByText(/This view is recorded/).length).toBeGreaterThan(0);
    expect(auditEntries('person.restricted_viewed')).toHaveLength(0);
    await user.click(show);
    await waitFor(() =>
      expect(auditEntries('person.restricted_viewed', target.id)).toHaveLength(1),
    );
    await within(dialog).findByText('This view is recorded.');
    // Enrichment is a second, separate press.
    await user.click(
      await within(dialog).findByRole('button', { name: 'Show onboarding answers' }),
    );
    await waitFor(() => expect(auditEntries('enrichment.viewed').length).toBeGreaterThan(0));
    expect(auditEntries('person.restricted_viewed', target.id)).toHaveLength(1);
  });

  it('refuses a claimed person’s contact change with the explanation', async () => {
    const target = claimedPerson();
    const { user } = renderWithProviders(<PeoplePage />, {
      route: `/admin/people?person=${target.id}`,
      path: '/admin/people',
      persona: 'sysadmin',
    });
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'Edit' }));
    const edit = (await screen.findAllByRole('dialog')).at(-1)!;
    const phone = await within(edit).findByLabelText(/^Phone/);
    fireEvent.change(phone, { target: { value: '+359 000 000 999' } });
    await user.click(within(edit).getByRole('button', { name: 'Save' }));
    expect(
      await within(edit).findByText(/changes their contact details|change their contact details/),
    ).toBeInTheDocument();
  });

  it('assigns a wave to the selected rows', async () => {
    const { user } = renderPage();
    await screen.findByRole('table');
    const boxes = await screen.findAllByRole('checkbox');
    await user.click(boxes[1]!);
    await user.click(await screen.findByRole('button', { name: /^Assign wave \(1\)/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Wave 3' }));
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(auditEntries('wave.assigned').length).toBeGreaterThan(0));
  });
});

describe('PeoplePage accessibility', () => {
  it.each(['en', 'bg'] as const)('has no axe violations in %s', async (lang) => {
    const { container } = renderPage({ lang });
    await screen.findByRole('table');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('has no axe violations with the drawer open', async () => {
    const target = claimedPerson();
    renderPage({ route: `/admin/people?person=${target.id}` });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Contacts');
    expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
  });
});
