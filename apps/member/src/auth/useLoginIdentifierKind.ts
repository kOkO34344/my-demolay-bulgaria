import { env } from '@/lib/env';

import type { IdentifierKind } from './schemas';

/**
 * What people type to sign in or to recover a password: an email address against a Supabase
 * project (GoTrue signs in by email), the demo username against the mock.
 */
export function useLoginIdentifierKind(): IdentifierKind {
  return env.dataSource === 'supabase' ? 'email' : 'username';
}
