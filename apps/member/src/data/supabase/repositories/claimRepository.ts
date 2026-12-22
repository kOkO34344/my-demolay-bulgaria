import type { ClaimRepository } from '@/data/repositories';

import { notYet } from '../notYet';
import type { SupabaseDeps } from '../rpc';

/** Stub (M2d.2): M2d.9 maps the methods to `claim_mine`, `claim_confirm`, `claim_set_step` and the `enrichment_*` RPCs. */
export function createSupabaseClaimRepository(_deps: SupabaseDeps): ClaimRepository {
  return {
    mine: () => notYet('claims.mine'),
    confirm: () => notYet('claims.confirm'),
    setStep: () => notYet('claims.setStep'),
    enrichment: () => notYet('claims.enrichment'),
    submitEnrichment: () => notYet('claims.submitEnrichment'),
    skipEnrichment: () => notYet('claims.skipEnrichment'),
  };
}
