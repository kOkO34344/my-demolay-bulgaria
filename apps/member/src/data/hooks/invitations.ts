import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent, sha256 } from '@/data/requestId';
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

/** A short fingerprint of the token: the token is a credential and never goes into a query key. */
function tokenKey(token: string): string {
  return [...sha256(new TextEncoder().encode(token)).slice(0, 8)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** Public preview behind an invitation link. Key: invitations.preview(hash of the token) */
export function useInvitationPreview(
  token: string | null | undefined,
  options?: QueryOptions<InvitationPreview>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.invitations.preview(token ? tokenKey(token) : ''),
    queryFn: () => repositories.invitations.preview(token ?? ''),
    enabled: !!token && (options?.enabled ?? true),
    retry: false,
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

/** A new link for a pending invitation; the old one stops working. */
export function useResendInvitation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (invitationId: ID) =>
      idempotent(() => repositories.invitations.resend(invitationId)),
    onSuccess: () => invalidateDomains(client, ['invitations', 'audit']),
  });
}
