import type { DuesRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/** The Supabase dues repository (M2f.7 fills it, on the RPCs of band 95). */
export function createSupabaseDuesRepository(deps: SupabaseDeps): DuesRepository {
  void deps;
  return {};
}
