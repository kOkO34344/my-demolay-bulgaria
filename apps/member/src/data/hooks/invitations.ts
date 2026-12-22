import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type { ID, InvitationInput, InvitationPreview, InvitationView } from '@/domain';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** Invitations in the subject's chapters. Key: invitations.list() */
export function useInvitations(options?: QueryOptions<InvitationView[]>) {
  return useQuery({
    queryKey: queryKeys.invitations.list(),
    queryFn: () => repositories.invitations.list(),
    ...options,
  });
}

/**
 * A short fingerprint of the token for the query key. The token is a credential in a URL: it never
 * goes into a query key (they appear in devtools and error reports), so the key uses this hash.
 */
export function tokenFingerprint(token: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i += 1) {
    hash = Math.imul(hash ^ token.charCodeAt(i), 0x01000193) >>> 0;
  }
  return `t${hash.toString(16)}`;
}

/** Public preview behind an invitation link. Key: invitations.preview(fingerprint of the token) */
export function useInvitationPreview(
  token: string | null | undefined,
  options?: QueryOptions<InvitationPreview>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.invitations.preview(tokenFingerprint(token ?? '')),
    queryFn: () => repositories.invitations.preview(token ?? ''),
    enabled: !!token && (options?.enabled ?? true),
    retry: false,
    // The link is used once; nothing about it should be kept in the cache after the page goes.
    gcTime: 0,
  });
}

export function useCreateInvitation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: InvitationInput) =>
      idempotent(() => repositories.invitations.create(input)),
    onSuccess: () => invalidateDomains(client, ['invitations', 'audit']),
  });
}

export function useRevokeInvitation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (invitationId: ID) =>
      idempotent(() => repositories.invitations.revoke(invitationId)),
    onSuccess: () => invalidateDomains(client, ['invitations', 'audit']),
  });
}

/** A new link for a pending invitation; the old link stops working. */
export function useResendInvitation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (invitationId: ID) =>
      idempotent(() => repositories.invitations.resend(invitationId)),
    onSuccess: () => invalidateDomains(client, ['invitations', 'audit']),
  });
}
