import { describe, expect, it } from 'vitest';

import { DEMO_CLAIM_TOKENS } from '@/data/mock/seed';
import { db } from '@/data/store';
import { clock } from '@/lib/clock';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import InvitationSignupPage from '../pages/InvitationSignupPage';

function renderClaim(token: string, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<InvitationSignupPage />, {
    route: `/invite/${token}`,
    path: '/invite/:token',
    persona: null,
    lang,
  });
}

type View = ReturnType<typeof renderClaim>;
type User = View['user'];

const invitationOf = (token: string) => db.list('invitations').find((i) => i.token === token)!;
const personOf = (token: string) =>
  db.require('personRecords', invitationOf(token).personId!, 'person');
const yearsAgo = (years: number) => `${clock.now().getUTCFullYear() - years}-03-20`;

const PASSWORD = 'Test!Claim2026';

/** Details step → continue (the claim asks only for what the record lacks). */
async function throughDetails(user: User, fill?: () => Promise<void>) {
  await screen.findByRole('heading', { level: 2, name: 'Your link' });
  await fill?.();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
}

async function throughAccount(user: User) {
  await user.type(await screen.findByLabelText('Phone'), '+359 888 000 333');
  await user.type(screen.getByLabelText('Password'), PASSWORD);
  await user.type(screen.getByLabelText('Confirm password'), PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
}

async function tickAndCreate(user: User) {
  await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
  await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
  await user.click(screen.getByRole('button', { name: 'Create account' }));
}

async function confirmCodes(user: User) {
  const notice = await screen.findByText('Simulated codes');
  const box = notice.closest('[data-slot="info-notice"]') ?? notice.parentElement?.parentElement;
  const [emailCode, phoneCode] = within(box as HTMLElement).getAllByText(/^\d{6}$/);
  const [emailInput, phoneInput] = screen.getAllByRole('textbox');
  await user.type(emailInput as HTMLElement, emailCode?.textContent ?? '');
  await user.type(phoneInput as HTMLElement, phoneCode?.textContent ?? '');
  await user.click(screen.getByRole('button', { name: 'Confirm' }));
}

const memberOfPerson = (token: string) =>
  db.require('members', personOf(token).claimedUserId!, 'member');

describe('claim at the first link click', () => {
  it('shows the preview without a birth date, phone or address', async () => {
    const person = personOf(DEMO_CLAIM_TOKENS.adult);
    const { queryClient } = renderClaim(DEMO_CLAIM_TOKENS.adult);
    expect(
      await screen.findByText(
        `Hello, ${person.firstNameEn}. You have been invited to open your member account.`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Open your DeMolay account' }),
    ).toBeInTheDocument();
    // Nothing is missing: no birth date and no parent field.
    expect(screen.queryByLabelText(/Date of birth/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Parent's email/)).not.toBeInTheDocument();
    // No names or DeM ID to type: they are on file.
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('DeM ID')).not.toBeInTheDocument();

    const scanned = [
      document.body.textContent ?? '',
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data ?? null),
      ),
    ];
    const secrets = [person.birthDate, person.phone, person.addressLine, person.city].filter(
      (value): value is string => !!value,
    );
    expect(secrets.length).toBeGreaterThan(0);
    for (const text of scanned) for (const secret of secrets) expect(text).not.toContain(secret);
  });

  it('claims an adult in one pass: active, signed in, three consent rows with one batch id', async () => {
    const { user } = renderClaim(DEMO_CLAIM_TOKENS.adult);
    await throughDetails(user);
    await throughAccount(user);
    await tickAndCreate(user);
    await confirmCodes(user);

    expect(await screen.findByText('Your account is ready')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Open the app' })).toHaveAttribute('href', '/');
    const person = personOf(DEMO_CLAIM_TOKENS.adult);
    expect(person.claimedUserId).not.toBeNull();
    expect(db.get('users', person.claimedUserId!)?.status).toBe('active');
    expect(db.getMeta('session')).not.toBeNull();
    const consents = memberOfPerson(DEMO_CLAIM_TOKENS.adult).private.consents;
    expect(consents.map((c) => c.kind).sort()).toEqual(['photo', 'privacy', 'terms']);
    expect(new Set(consents.map((c) => c.batchId)).size).toBe(1);
    expect(consents[0]?.batchId).toBeTruthy();
  });

  it('asks for a birth date the record lacks, requires it, and flags it self-declared', async () => {
    const { user } = renderClaim(DEMO_CLAIM_TOKENS.noBirthDate);
    await screen.findByRole('heading', { level: 2, name: 'Your link' });
    expect(screen.getByText('your date of birth')).toBeInTheDocument();
    // An adult has no parent field.
    expect(screen.queryByLabelText(/Parent's email/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Date of birth/)).toHaveFocus();

    await user.type(screen.getByLabelText(/Date of birth/), yearsAgo(19));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await throughAccount(user);
    await tickAndCreate(user);
    await confirmCodes(user);
    expect(await screen.findByText('Your account is ready')).toBeInTheDocument();
    const person = personOf(DEMO_CLAIM_TOKENS.noBirthDate);
    expect(person.birthDate).toBe(yearsAgo(19));
    expect(person.birthDateSelfDeclared).toBe(true);
  });

  it('shows the parent field once a typed date makes the person a minor', async () => {
    const { user } = renderClaim(DEMO_CLAIM_TOKENS.noBirthDate);
    await user.type(await screen.findByLabelText(/Date of birth/), yearsAgo(16));
    expect(await screen.findByLabelText(/Parent's email/)).toBeInTheDocument();
    expect(screen.getByText(/a parent will get an email from us/)).toBeInTheDocument();
  });

  it('asks a person of 15 for a parent email other than their own and ends pending', async () => {
    const { user } = renderClaim(DEMO_CLAIM_TOKENS.minor15);
    await screen.findByRole('heading', { level: 2, name: 'Your link' });
    expect(
      screen.getByText(
        /a parent will get an email from us and an administrator will check both accounts/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Date of birth/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/A parent's e-mail address is required/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Parent's email/)).toHaveFocus();

    // The member's own address is refused by the server, back on the details step.
    await user.type(
      screen.getByLabelText(/Parent's email/),
      invitationOf(DEMO_CLAIM_TOKENS.minor15).email,
    );
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await throughAccount(user);
    await tickAndCreate(user);
    expect(
      await screen.findByText(
        'Your parent’s email address must differ from your own.'.replace('’', "'"),
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Your link' })).toBeInTheDocument();

    const parent = screen.getByLabelText(/Parent's email/);
    await user.clear(parent);
    await user.type(parent, 'parent.person@example.org');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    await confirmCodes(user);

    expect(await screen.findByText('Waiting for your parent')).toBeInTheDocument();
    // Only the domain of the parent's address is shown.
    expect(screen.getByText(/an address on example\.org/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('parent.person');
    const person = personOf(DEMO_CLAIM_TOKENS.minor15);
    expect(db.get('users', person.claimedUserId!)?.status).toBe('pending');
    expect(screen.queryByRole('link', { name: 'Open the app' })).not.toBeInTheDocument();
  });

  it('ends a person of 13 pending with no consent rows until a parent gives them', async () => {
    const { user } = renderClaim(DEMO_CLAIM_TOKENS.minor13);
    await screen.findByRole('heading', { level: 2, name: 'Your link' });
    await user.type(screen.getByLabelText(/Parent's email/), 'parent.thirteen@example.org');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await throughAccount(user);
    expect(
      await screen.findByText(/You are under 14, so a parent will confirm this for you/),
    ).toBeInTheDocument();
    await tickAndCreate(user);
    await confirmCodes(user);
    expect(await screen.findByText('Waiting for your parent')).toBeInTheDocument();
    const person = personOf(DEMO_CLAIM_TOKENS.minor13);
    expect(db.get('users', person.claimedUserId!)?.status).toBe('pending');
    expect(memberOfPerson(DEMO_CLAIM_TOKENS.minor13).private.consents).toEqual([]);
  });

  it('blocks submit while a required box is unchecked, with its own text, and moves focus to it', async () => {
    const { user } = renderClaim(DEMO_CLAIM_TOKENS.adult);
    await throughDetails(user);
    await throughAccount(user);
    const terms = await screen.findByRole('checkbox', { name: /terms of use/ });
    const privacy = screen.getByRole('checkbox', { name: /privacy notice/ });
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Accept the terms of use to continue.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Accept the privacy notice and the data protection information to continue.',
      ),
    ).toBeInTheDocument();
    expect(terms).toHaveFocus();
    // One box ticked: only the other one is still refused.
    await user.click(terms);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText(
        'Accept the privacy notice and the data protection information to continue.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Accept the terms of use to continue.')).not.toBeInTheDocument();
    expect(privacy).toHaveFocus();
    expect(screen.queryByText('Simulated codes')).not.toBeInTheDocument();
  });

  it('shows one neutral message for a used link, an expired link and an unknown link', async () => {
    // Used: claim the adult first, then open the same link again.
    const first = renderClaim(DEMO_CLAIM_TOKENS.adult);
    await throughDetails(first.user);
    await throughAccount(first.user);
    await tickAndCreate(first.user);
    await confirmCodes(first.user);
    await screen.findByText('Your account is ready');
    first.unmount();

    const messages: string[] = [];
    const expired = invitationOf(DEMO_CLAIM_TOKENS.minor15);
    db.upsert('invitations', {
      ...expired,
      expiresAt: new Date(clock.now().getTime() - 1000).toISOString(),
    });
    for (const token of [DEMO_CLAIM_TOKENS.adult, DEMO_CLAIM_TOKENS.minor15, 'f'.repeat(32)]) {
      const view = renderClaim(token);
      const title = await screen.findByText("This link doesn't work");
      messages.push(title.closest('[data-slot="empty-state"], div')?.textContent ?? '');
      expect(
        screen.getByText(/Ask your chapter or the national office for a new link/),
      ).toBeInTheDocument();
      view.unmount();
    }
    expect(new Set(messages).size).toBe(1);
  });

  it('keeps the token out of the address and the query keys', async () => {
    const { queryClient } = renderClaim(DEMO_CLAIM_TOKENS.adult);
    await screen.findByRole('heading', { level: 2, name: 'Your link' });
    await waitFor(() => expect(window.location.pathname).toBe('/signup'));
    expect(
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.queryKey),
      ),
    ).not.toContain(DEMO_CLAIM_TOKENS.adult);
  });

  it('renders in Bulgarian', async () => {
    renderClaim(DEMO_CLAIM_TOKENS.adult, 'bg');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Отворете профила си в DeMolay' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Вашата покана' })).toBeInTheDocument();
  });

  it('has no axe violations on any step, in both languages', async () => {
    for (const lang of ['en', 'bg'] as const) {
      const { user, container, unmount } = renderClaim(DEMO_CLAIM_TOKENS.noBirthDate, lang);
      await user.type(
        await screen.findByLabelText(/\d|Date|Дата/, { selector: 'input[type=date]' }),
        yearsAgo(15),
      );
      await screen.findByLabelText(/Parent|родител/i);
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      await user.type(screen.getByLabelText(/Parent|родител/i), 'parent.axe@example.org');
      await user.click(
        screen.getByRole('button', { name: lang === 'en' ? 'Continue' : /Напред|Продължи/ }),
      );
      await screen.findByLabelText(lang === 'en' ? 'Phone' : /Телефон/);
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      unmount();
    }
  });
});
