import { afterEach, describe, expect, it, vi } from 'vitest';

import { MfaGate } from '@/components/layout/MfaGate';
import { repositories } from '@/data/registry';
import { ValidationError } from '@/data/errors';
import type { MfaState } from '@/domain';
import { axeViolations, renderWithProviders, screen, waitFor } from '@/test';

function state(over: Partial<MfaState>): MfaState {
  return { required: false, enforced: true, enrolled: false, level: 'aal1', ...over };
}

function renderGate(over: Partial<MfaState>) {
  vi.spyOn(repositories.auth, 'getMfaState').mockResolvedValue(state(over));
  return renderWithProviders(
    <MfaGate>
      <p>the member area</p>
    </MfaGate>,
    { persona: 'sysadmin' },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MfaGate', () => {
  it('lets an ordinary member through', async () => {
    renderGate({});
    expect(await screen.findByText('the member area')).toBeInTheDocument();
  });

  it('lets a member through when enforcement is off, even for a required role', async () => {
    renderGate({ required: true, enforced: false });
    expect(await screen.findByText('the member area')).toBeInTheDocument();
  });

  it('lets a member who has entered the code through', async () => {
    renderGate({ required: true, enrolled: true, level: 'aal2' });
    expect(await screen.findByText('the member area')).toBeInTheDocument();
  });

  it('shows only the code screen and sign out to an enrolled member below aal2', async () => {
    const { container } = renderGate({ required: true, enrolled: true });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Enter your code' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Code from the app')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByText('the member area')).not.toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows the code screen to a voluntary enrolled member as well', async () => {
    renderGate({ required: false, enrolled: true });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Enter your code' }),
    ).toBeInTheDocument();
  });

  it('forces the enrolment screen on a required member without an app, and nothing else', async () => {
    vi.spyOn(repositories.auth, 'startMfaEnrolment').mockResolvedValue({
      factorId: 'f1',
      qrCode: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>',
      secret: 'JBSWY3DPEHPK3PXP',
      uri: 'otpauth://totp/x',
    });
    const { container } = renderGate({ required: true });
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Protect your account with a second step',
      }),
    ).toBeInTheDocument();
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /QR code/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByText('the member area')).not.toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('verifies the first code with the new factor and then lets the member in', async () => {
    vi.spyOn(repositories.auth, 'startMfaEnrolment').mockResolvedValue({
      factorId: 'f1',
      qrCode: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>',
      secret: 'JBSWY3DPEHPK3PXP',
      uri: 'otpauth://totp/x',
    });
    const verify = vi.spyOn(repositories.auth, 'verifyMfaEnrolment').mockResolvedValue();
    const { user } = renderGate({ required: true });
    vi.spyOn(repositories.auth, 'getMfaState').mockResolvedValue(
      state({ required: true, enrolled: true, level: 'aal2' }),
    );
    await user.type(await screen.findByLabelText('Code from the app'), '123456');
    await user.click(screen.getByRole('button', { name: 'Confirm and continue' }));
    await waitFor(() => expect(verify).toHaveBeenCalledWith('f1', '123456'));
    expect(await screen.findByText('the member area')).toBeInTheDocument();
  });

  it('refuses a code that is not six digits without calling the server', async () => {
    const challenge = vi.spyOn(repositories.auth, 'challengeMfa').mockResolvedValue();
    const { user } = renderGate({ enrolled: true });
    await user.type(await screen.findByLabelText('Code from the app'), '12ab');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the 6 digits of the code.');
    expect(challenge).not.toHaveBeenCalled();
  });

  it('says so when the code is wrong and stays on the code screen', async () => {
    vi.spyOn(repositories.auth, 'challengeMfa').mockRejectedValue(
      new ValidationError({ code: 'mfa.errors.invalidCode' }),
    );
    const { user } = renderGate({ enrolled: true });
    await user.type(await screen.findByLabelText('Code from the app'), '000000');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The code is not right or has expired',
    );
    expect(screen.queryByText('the member area')).not.toBeInTheDocument();
  });

  it('speaks to the member as "ти" in Bulgarian', async () => {
    vi.spyOn(repositories.auth, 'getMfaState').mockResolvedValue(state({ enrolled: true }));
    renderWithProviders(
      <MfaGate>
        <p>x</p>
      </MfaGate>,
      { persona: 'sysadmin', lang: 'bg' },
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Въведи кода си' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Нямаш достъп до телефона си/)).toBeInTheDocument();
  });
});
