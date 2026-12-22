import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import { db } from '@/data/store';
import { DEMO_PERSONAS, type DemoPersonaId } from '@/domain';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import ProfilePage from './ProfilePage';

afterEach(() => {
  toast.dismiss();
  vi.restoreAllMocks();
});

function renderPage(
  persona: DemoPersonaId = 'active_member',
  route = '/profile',
  lang: 'en' | 'bg' = 'en',
) {
  return renderWithProviders(<ProfilePage />, { route, path: '/profile', persona, lang });
}

async function loaded() {
  await screen.findByRole('heading', { level: 2, name: /^(Personal details|Лични данни)$/ });
}

describe('ProfilePage', () => {
  it('renders the member data, including the restricted fields of the owner', async () => {
    renderPage();
    await loaded();
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument();
    expect(screen.getByText('Martin Georgiev')).toBeInTheDocument();
    expect(screen.getByText('DeMolay ID')).toBeInTheDocument();
    expect(screen.getByText('member.demo')).toBeInTheDocument();
    expect(screen.getByText(/^\+359/)).toBeInTheDocument();
    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Accepted documents' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Notification preferences/ })).toHaveAttribute(
      'href',
      '/notifications?tab=preferences',
    );
    expect(await screen.findByRole('link', { name: /My onboarding answers/ })).toHaveAttribute(
      'href',
      '/onboarding',
    );
  });

  it('renders for every demo persona without an error', async () => {
    for (const persona of DEMO_PERSONAS) {
      const { unmount } = renderPage(persona);
      await loaded();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('the parent has no DeMolay ID, no directory switch and sees the child by name only', async () => {
    renderPage('parent');
    await loaded();
    expect(screen.queryByText('DeMolay ID')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.getByText('Martin Georgiev')).toBeInTheDocument();
    expect(screen.getByText('Your children')).toBeInTheDocument();
    expect(screen.queryByText(/martin\.georgiev|member\.demo/i)).not.toBeInTheDocument();
  });

  it('has a directory switch for members and no allow-messages switch for anyone', async () => {
    renderPage();
    await loaded();
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(1);
    expect(switches[0]).toHaveAccessibleName('Show me in the chapter directory');
    expect(screen.queryByRole('switch', { name: /message/i })).not.toBeInTheDocument();
  });

  it('keeps Save disabled until the form is dirty, then audits field names only', async () => {
    const { user } = renderPage();
    await loaded();
    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    const bio = screen.getByRole('textbox', { name: /About me/ });
    await user.clear(bio);
    await user.type(bio, 'Robotics and football.');
    expect(save).toBeEnabled();
    await user.click(save);
    expect(await screen.findByText('Your profile was saved.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    const entry = db
      .find('auditLog', (e) => e.action === 'member.profile_updated')
      .find((e) => e.entityId === 'u-member');
    expect(entry?.metadata).toEqual({ fields: ['bio'] });
    expect(JSON.stringify(entry)).not.toContain('Robotics');
  });

  it('shows the localized error for an invalid phone number', async () => {
    const { user } = renderPage();
    await loaded();
    await user.type(screen.getByRole('textbox', { name: 'New phone number' }), 'call me');
    await user.click(screen.getByRole('button', { name: 'Send a code' }));
    expect(await screen.findByText('Enter a valid phone number.')).toBeInTheDocument();
    expect(db.get('members', 'u-member')?.pendingPhone).toBeUndefined();
  });

  it('changes the phone only after the code is confirmed', async () => {
    const { user } = renderPage();
    await loaded();
    const before = db.get('members', 'u-member')?.private.phone;
    await user.type(screen.getByRole('textbox', { name: 'New phone number' }), '+359 000 000 999');
    await user.click(screen.getByRole('button', { name: 'Send a code' }));
    expect(await screen.findByText('Waiting for confirmation')).toBeInTheDocument();
    expect(db.get('members', 'u-member')?.private.phone).toBe(before);
    const demo = await screen.findByText(/^Demo code: \d{6}$/);
    const code = /\d{6}/.exec(demo.textContent ?? '')?.[0] ?? '';
    const input = screen.getByRole('textbox', { name: /Confirmation code/ });
    expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    // The next step is the code, so the focus goes there.
    await waitFor(() => expect(input).toHaveFocus());
    await user.type(input, code === '123456' ? '654321' : '123456');
    await user.click(screen.getByRole('button', { name: 'Confirm number' }));
    expect(await screen.findByText('This code is not correct.')).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, code);
    await user.click(screen.getByRole('button', { name: 'Confirm number' }));
    await waitFor(() =>
      expect(screen.queryByText('Waiting for confirmation')).not.toBeInTheDocument(),
    );
    expect(db.get('members', 'u-member')?.private.phone).toBe('+359 000 000 999');
    // The code form is gone; the focus goes to the number that is confirmed now.
    await waitFor(() => expect(document.activeElement).toHaveTextContent('+359 000 000 999'));
    expect(document.title).not.toContain('999');
  });

  it('changes the password and lets the member sign in with it', async () => {
    const { user } = renderPage();
    await loaded();
    const current = screen.getByLabelText('Current password');
    const next = screen.getByLabelText('New password');
    expect(current).toHaveAttribute('autocomplete', 'current-password');
    expect(next).toHaveAttribute('autocomplete', 'new-password');
    await user.type(current, 'Demo!Member2026');
    await user.type(next, 'abc');
    const rules = screen.getByRole('list', { name: /password/i });
    expect(within(rules).getAllByText(/not met/).length).toBeGreaterThan(0);
    await user.clear(next);
    await user.type(next, 'New!Password2026');
    await user.type(screen.getByLabelText('Confirm new password'), 'New!Password2026');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText(/Your password was changed/)).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toHaveValue('');
    await expect(
      repositories.auth.login({
        username: 'member.demo',
        password: 'New!Password2026',
        remember: false,
      }),
    ).resolves.toBeTruthy();
  });

  it('maps a wrong current password and a weak new password to their fields', async () => {
    const { user } = renderPage();
    await loaded();
    await user.type(screen.getByLabelText('Current password'), 'Wrong!Pass2026');
    await user.type(screen.getByLabelText('New password'), 'New!Password2026');
    await user.type(screen.getByLabelText('Confirm new password'), 'New!Password2026');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Your current password is incorrect.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'weak');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() =>
      expect(screen.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true'),
    );
  });

  it('lists only the consents that exist and disables the avatar upload without photo consent', async () => {
    db.update(
      'members',
      'u-member',
      (m) => ({
        ...m,
        private: { ...m.private, consents: m.private.consents.filter((c) => c.kind !== 'photo') },
      }),
      'member',
    );
    renderPage();
    await loaded();
    const list = screen.getByRole('list', { name: 'Accepted documents' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).queryByText('Photo consent')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose a photo' })).toBeDisabled();
    expect(screen.getByText(/no photo consent on your account/)).toBeInTheDocument();
  });

  it('enables the avatar upload with photo consent', async () => {
    renderPage();
    await loaded();
    expect(screen.getByRole('button', { name: 'Choose a photo' })).toBeEnabled();
  });

  it('scrolls to the section named by the hash', async () => {
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    renderPage('active_member', '/profile#security');
    await loaded();
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(document.getElementById('security')).toContainElement(
      document.getElementById('password'),
    );
  });

  it('every seeded notification link to /profile targets an existing section', async () => {
    const targets = [
      ...new Set(
        db
          .list('notifications')
          .map((n) => n.link?.to ?? '')
          .filter((to) => to.startsWith('/profile')),
      ),
    ];
    expect(targets.length).toBeGreaterThan(0);
    for (const to of targets) {
      const hash = to.split('#')[1];
      const { unmount } = renderPage('active_member', to);
      await loaded();
      if (hash) expect(document.getElementById(hash)).not.toBeNull();
      unmount();
    }
  });

  it('renders in Bulgarian', async () => {
    renderPage('active_member', '/profile', 'bg');
    await screen.findByRole('heading', { level: 2, name: 'Лични данни' });
    expect(screen.getByRole('button', { name: 'Запази промените' })).toBeDisabled();
    expect(screen.getByRole('list', { name: 'Приети документи' })).toBeInTheDocument();
  });

  it.each(['en', 'bg'] as const)('has no axe violations (%s)', async (lang) => {
    const { container } = renderPage('active_member', '/profile', lang);
    await screen.findByRole('heading', { level: 2, name: /^(Personal details|Лични данни)$/ });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('shows an error state with retry when the profile cannot be loaded', async () => {
    vi.spyOn(repositories.members, 'getMe').mockRejectedValueOnce(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

describe('ProfilePage: message language (decision 42)', () => {
  it('saves the language of emails and text messages with the same call and shows it again', async () => {
    const { user } = renderPage();
    await loaded();
    const select = screen.getByRole('combobox', { name: 'Language for emails and text messages' });
    expect(select).toHaveTextContent('Български');
    expect(
      screen.getByText('Codes and emails from DeMolay Bulgaria come in this language.'),
    ).toBeVisible();
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: 'English' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Your profile was saved.')).toBeInTheDocument();
    expect(db.require('members', 'u-member').language).toBe('en');
    const entry = db
      .find('auditLog', (e) => e.action === 'member.profile_updated')
      .find((e) => e.entityId === 'u-member');
    expect(entry?.metadata).toEqual({ fields: ['language'] });
  });

  it('is separate from the interface language and clean for accessibility in Bulgarian', async () => {
    const { container } = renderPage('active_member', '/profile', 'bg');
    await screen.findByRole('heading', { level: 2, name: 'Лични данни' });
    expect(
      screen.getByRole('combobox', { name: 'Език за имейли и текстови съобщения' }),
    ).toHaveTextContent('Български');
    expect(await axeViolations(container)).toEqual([]);
  });
});
