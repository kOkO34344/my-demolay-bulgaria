import { describe, expect, it } from 'vitest';

import type { PersonDetail } from '@/domain/types/people';
import { db } from '@/data/store';
import { auditEntries } from '@/data/mock/testing';
import { fireEvent, renderWithProviders, screen, waitFor, within } from '@/test';

import { PersonEditDialog } from './PersonEditDialog';
import { personToForm, toPersonUpdate } from './personForm';

const unclaimed = () => db.list('personRecords').find((p) => !p.claimedUserId && p.email)!;

describe('toPersonUpdate', () => {
  const base = personToForm({
    firstName: { en: 'Asen', bg: 'Асен' },
    middleName: { en: '', bg: '' },
    lastName: { en: 'Popov', bg: 'Попов' },
    chapterId: 'ch-1',
    importedMemberType: 'active',
    diStatus: null,
    advisorStatus: null,
    email: 'a@example.test',
    phone: null,
    addressLine: null,
    city: null,
    postalCode: null,
    country: null,
    birthDate: null,
    demId: null,
  } as unknown as PersonDetail);

  it('sends only what changed and turns an emptied optional field into null', () => {
    expect(toPersonUpdate({ ...base, email: '', phone: ' +359 000 000 111 ' }, base)).toEqual({
      email: null,
      phone: '+359 000 000 111',
    });
    expect(toPersonUpdate(base, base)).toEqual({});
  });
});

describe('PersonEditDialog', () => {
  it('refuses an empty required name and an invalid email without saving', async () => {
    const person = unclaimed();
    const { user } = renderWithProviders(
      <PersonEditDialog personId={person.id} onClose={() => {}} />,
      {
        persona: 'sysadmin',
      },
    );
    await screen.findByText('Name in English');
    const dialog = screen.getByRole('dialog');
    const first = await within(dialog).findByLabelText(/^First name/, {
      selector: 'input[lang="en"]',
    });
    fireEvent.change(first, { target: { value: '' } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), {
      target: { value: 'not-an-email' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(
        within(dialog).getAllByText(/./, { selector: '[role="alert"], [data-slot="form-message"]' })
          .length,
      ).toBeGreaterThan(0),
    );
    expect(auditEntries('person.updated', person.id)).toHaveLength(0);
  });

  it('saves a valid change and audits the updated field names only', async () => {
    const person = unclaimed();
    const { user } = renderWithProviders(
      <PersonEditDialog personId={person.id} onClose={() => {}} />,
      {
        persona: 'sysadmin',
      },
    );
    await screen.findByText('Name in English');
    const dialog = screen.getByRole('dialog');
    fireEvent.change(await within(dialog).findByLabelText(/^City/), {
      target: { value: 'Plovdiv' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(auditEntries('person.updated', person.id)).toHaveLength(1));
    expect(JSON.stringify(auditEntries('person.updated', person.id)[0]?.metadata)).not.toContain(
      'Plovdiv',
    );
  });
});
