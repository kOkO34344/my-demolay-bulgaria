import { describe, expect, it } from 'vitest';

import { NATIONAL_SCOPE } from '@/auth/scope';
import { auditEntries } from '@/data/mock/testing';
import { db } from '@/data/store';
import { queryKeys } from '@/data/hooks/queryKeys';
import { renderWithProviders, screen, waitFor } from '@/test';

import { EnrichmentSection } from './EnrichmentSection';
import { RestrictedSection } from './RestrictedSection';

const person = () => db.list('personRestricted').find((r) => r.employerName || r.beliefAnswer)!;

describe('RestrictedSection', () => {
  it('renders nothing, and requests nothing, without person.restricted.read', () => {
    const row = person();
    renderWithProviders(
      <>
        <RestrictedSection personId={row.id} />
        <EnrichmentSection personId={row.id} />
      </>,
      { grants: { roles: [{ role: 'nat_sec', scope: NATIONAL_SCOPE }] } },
    );
    expect(screen.queryByText('Restricted data')).not.toBeInTheDocument();
    expect(screen.queryByText('Onboarding answers')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(auditEntries('person.restricted_viewed')).toHaveLength(0);
  });

  it('asks nothing until the button is pressed, then shows the values and one audit entry', async () => {
    const row = person();
    const { user, queryClient } = renderWithProviders(<RestrictedSection personId={row.id} />, {
      persona: 'sysadmin',
    });
    expect(
      screen.getByText('This view is recorded. Open it only when you need it.'),
    ).toBeInTheDocument();
    expect(auditEntries('person.restricted_viewed')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Show restricted data' }));
    await waitFor(() => expect(auditEntries('person.restricted_viewed', row.id)).toHaveLength(1));
    const value = row.employerName ?? row.beliefAnswer ?? '';
    expect(await screen.findByText(value)).toBeInTheDocument();
    // Query keys carry the opaque id, never a restricted value.
    expect(JSON.stringify(queryKeys.people.restricted(row.id))).not.toContain(value);
    expect(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => JSON.stringify(q.queryKey))
        .join(),
    ).not.toContain(value);
  });
});
