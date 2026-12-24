import { useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { useSubject } from '@/auth';
import type { ID } from '@/domain';

/**
 * Whose dues the page shows: the `person` search parameter, else the first linked child of a parent, else the signed-in
 * person. The repository decides whether the caller may see that person (a stranger is "not found").
 */
export function usePayerTarget(): { person: ID | undefined; children: ID[] } {
  const subject = useSubject();
  const [params] = useSearchParams();
  const children = useMemo(() => subject?.linkedMemberIds ?? [], [subject]);
  const requested = params.get('person');
  return { person: requested ?? children[0] ?? undefined, children };
}

/** The i18n context of sentences that address the reader: a member reads "ти", a parent reads "вие". */
export function voiceOf(payerIs: 'self' | 'parent'): { context?: 'parent' } {
  return payerIs === 'parent' ? { context: 'parent' } : {};
}
