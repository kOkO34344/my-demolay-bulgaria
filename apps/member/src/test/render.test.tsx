import { describe, expect, it } from 'vitest';

import { NATIONAL_SCOPE } from '@/auth/scope';

import { renderWithProviders } from './render';

describe('renderWithProviders grants', () => {
  it('signs in a subject with exactly the given grants', () => {
    const { session } = renderWithProviders(<p>x</p>, {
      grants: { roles: [{ role: 'exec_director', scope: NATIONAL_SCOPE }] },
    });
    expect(session?.subject.roles).toEqual([{ role: 'exec_director', scope: NATIONAL_SCOPE }]);
  });

  it('rejects grants combined with actAs', () => {
    expect(() =>
      renderWithProviders(<p>x</p>, { grants: { roles: [] }, actAs: 'sysadmin' }),
    ).toThrow(/mutually exclusive/);
  });
});
