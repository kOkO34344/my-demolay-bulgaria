/// <reference types="node" />
/**
 * M4a.5 integration test: sign-in refusals, change password and the reset by emailed code, with the
 * real adapter in Node against the local stack (`npm run test:integration -- auth`). The password
 * flows use the dedicated fixture member `x-adult-member` and put its password back afterwards.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError, UnauthorizedError, ValidationError } from '@/data/errors';
import { adminClient } from '@/test/stack/client';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';
import { mailbox } from '@/test/stack/mail';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const open: SupabaseDeps[] = [];

function setup() {
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  return { deps, auth: createSupabaseRepositories(deps).auth };
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

const emailOf = (key: string): string => {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  return record.email;
};
const login = (auth: ReturnType<typeof setup>['auth'], username: string, password: string) =>
  auth.login({ username, password, remember: true });

async function restorePassword(key: string): Promise<void> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const { error } = await adminClient().auth.admin.updateUserById(record.id, {
    password: e2eCredentials().password,
  });
  if (error) throw error;
}

const NEW_PASSWORD = 'Brand!New-Pass-2026';

describe('sign-in', () => {
  it('signs a member in by email, in any letter case', async () => {
    const { auth } = setup();
    const session = await login(auth, emailOf('u-member').toUpperCase(), e2eCredentials().password);
    expect(session.user.id).toBe(personaTable()['u-member']?.id);
  });

  it('gives a wrong password and an unknown email the same generic error', async () => {
    const wrong = await login(setup().auth, emailOf('u-member'), 'not-the-password').catch(
      (e: unknown) => e,
    );
    const unknown = await login(setup().auth, 'nobody@example.org', 'whatever').catch(
      (e: unknown) => e,
    );
    expect(wrong).toBeInstanceOf(UnauthorizedError);
    expect(unknown).toBeInstanceOf(UnauthorizedError);
    expect((wrong as UnauthorizedError).reason).toBe('invalid_credentials');
    expect((unknown as UnauthorizedError).reason).toBe('invalid_credentials');
  });

  it.each([
    ['x-locked-pending', 'account_pending'],
    ['x-locked-suspended', 'account_suspended'],
    ['x-locked-expelled', 'account_expelled'],
  ])('%s is refused with %s after a correct password', async (key, reason) => {
    const { auth, deps } = setup();
    const error = await login(auth, emailOf(key), e2eCredentials().password).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe(reason);
    // Nothing is left behind.
    expect((await deps.client.auth.getSession()).data.session).toBeNull();
  });
});

describe('change password', () => {
  it('re-authenticates, changes the password and signs in with the new one', async () => {
    const key = 'x-adult-member';
    try {
      const { auth } = setup();
      await login(auth, emailOf(key), e2eCredentials().password);
      await auth.changePassword({
        currentPassword: e2eCredentials().password,
        newPassword: NEW_PASSWORD,
      });
      const fresh = setup();
      await expect(
        login(fresh.auth, emailOf(key), e2eCredentials().password),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      const session = await login(fresh.auth, emailOf(key), NEW_PASSWORD);
      expect(session.user.id).toBe(personaTable()[key]?.id);
    } finally {
      await restorePassword(key);
    }
  });

  it('a wrong current password is a field error and changes nothing', async () => {
    const { auth } = setup();
    await login(auth, emailOf('x-adult-member'), e2eCredentials().password);
    const error = await auth
      .changePassword({ currentPassword: 'wrong-password', newPassword: NEW_PASSWORD })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({
      currentPassword: 'common.errors.currentPasswordIncorrect',
    });
    await expect(
      login(setup().auth, emailOf('x-adult-member'), e2eCredentials().password),
    ).resolves.toBeTruthy();
  });

  it('a weak new password is a newPassword error', async () => {
    const { auth } = setup();
    await login(auth, emailOf('x-adult-member'), e2eCredentials().password);
    await expect(
      auth.changePassword({ currentPassword: e2eCredentials().password, newPassword: 'abc' }),
    ).rejects.toMatchObject({ fieldErrors: { newPassword: expect.any(String) as string } });
  });
});

describe('reset by emailed code', () => {
  it('sends a code, accepts it once and leaves nobody signed in', async () => {
    const key = 'x-adult-member';
    const email = emailOf(key);
    try {
      await mailbox.clear();
      const { auth, deps } = setup();
      const ticket = await auth.requestPasswordReset({ identifier: email });
      expect(ticket).toMatchObject({ delivery: 'email', identifier: email });
      expect(ticket.simulatedCode).toBeUndefined();

      const mail = await mailbox.waitForMail({ to: email });
      const code = mailbox.codeIn(mail);

      await expect(
        auth.resetPassword({ identifier: email, code: '000000', newPassword: NEW_PASSWORD }),
      ).rejects.toMatchObject({ fieldErrors: { code: 'common.errors.invalidResetCode' } });

      await auth.resetPassword({ identifier: email, code, newPassword: NEW_PASSWORD });
      expect((await deps.client.auth.getSession()).data.session).toBeNull();

      // The code works once.
      await expect(
        auth.resetPassword({ identifier: email, code, newPassword: NEW_PASSWORD }),
      ).rejects.toMatchObject({ fieldErrors: { code: 'common.errors.invalidResetCode' } });

      await expect(login(setup().auth, email, NEW_PASSWORD)).resolves.toBeTruthy();
    } finally {
      await restorePassword(key);
    }
  });

  it('answers an unknown email like a known one', async () => {
    const { auth } = setup();
    await expect(
      auth.requestPasswordReset({ identifier: 'nobody@example.org' }),
    ).resolves.toMatchObject({ delivery: 'email' });
  });
});
