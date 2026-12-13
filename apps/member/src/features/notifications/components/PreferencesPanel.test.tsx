import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { repositories } from '@/data/registry';
import { db } from '@/data/store';
import { NOTIFICATION_CATEGORIES, type DemoPersonaId } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations, waitFor } from '@/test';

import { PreferencesPanel } from './PreferencesPanel';

afterEach(() => {
  toast.dismiss();
  vi.restoreAllMocks();
});

function renderPanel(persona: DemoPersonaId = 'active_member', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<PreferencesPanel />, { persona, lang });
}

const emailSwitch = (category: string) =>
  screen.findByRole('switch', { name: new RegExp(`^By email: ${category}$`) });

describe('PreferencesPanel', () => {
  it('sends the whole object on save and shows the persisted values afterwards', async () => {
    const { user } = renderPanel();
    const update = vi.spyOn(repositories.notifications, 'updatePreferences');
    const before = await repositories.notifications.getPreferences();
    const announcements = await emailSwitch('Announcements');
    expect(announcements).toBeChecked();

    await user.click(announcements);
    await user.click(screen.getByRole('switch', { name: /^In the app: Chapter$/ }));
    await user.click(screen.getByRole('combobox', { name: 'Email digest' }));
    await user.click(await screen.findByRole('option', { name: 'Daily' }));
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = update.mock.calls[0]?.[0];
    expect(Object.keys(sent?.categories ?? {}).sort()).toEqual([...NOTIFICATION_CATEGORIES].sort());
    expect(sent?.digest).toBe('daily');
    expect(sent?.categories.announcements.email).toBe(false);
    expect(sent?.categories.chapter.inApp).toBe(!before.categories.chapter.inApp);
    expect(sent?.categories.events).toEqual(before.categories.events);
    expect(await screen.findByText('Notification preferences saved.')).toBeInTheDocument();
    expect(await repositories.notifications.getPreferences()).toEqual(sent);
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();
  });

  it('Reset discards edits', async () => {
    const { user } = renderPanel();
    const toggle = await emailSwitch('Events');
    const was = toggle.getAttribute('aria-checked');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-checked')).not.toBe(was);
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(toggle.getAttribute('aria-checked')).toBe(was);
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();
  });

  it('locks the in-app switch of the account category and explains why', async () => {
    renderPanel();
    const locked = await screen.findByRole('switch', { name: /^In the app: Account$/ });
    expect(locked).toBeDisabled();
    expect(locked).toBeChecked();
    expect(locked).toHaveAccessibleDescription(/cannot be switched off/);
  });

  it('loads non-default values for a quiet profile', async () => {
    db.update('members', DEMO_USER_IDS.active_member, (m) => ({
      ...m,
      notificationPreferences: {
        digest: 'off',
        categories: Object.fromEntries(
          NOTIFICATION_CATEGORIES.map((c) => [c, { inApp: true, email: false }]),
        ) as typeof m.notificationPreferences.categories,
      },
    }));
    renderPanel();
    for (const name of ['Announcements', 'Events', 'Resources']) {
      expect(await emailSwitch(name)).not.toBeChecked();
    }
    expect(screen.getByRole('combobox', { name: 'Email digest' })).toHaveTextContent('Off');
  });

  it('tells the user that no real emails are sent, and has no axe violations in both languages', async () => {
    const en = renderPanel();
    expect(
      await screen.findByText(/No real emails are sent in this prototype/),
    ).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(en.container))).toEqual([]);
    en.unmount();
    const bg = renderPanel('active_member', 'bg');
    expect(await screen.findByText(/не се изпращат реални имейли/)).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(bg.container))).toEqual([]);
  });
});
