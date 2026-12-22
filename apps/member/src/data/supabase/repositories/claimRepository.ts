import type { ClaimRepository } from '@/data/repositories';

import { notYet } from '../notYet';
import type { SupabaseDeps } from '../rpc';

/** Stub (M2d.2): M2d.9 maps the methods to `claim_mine`, `claim_confirm`, `claim_set_step` and the `enrichment_*` RPCs. */
export function createSupabaseClaimRepository(_deps: SupabaseDeps): ClaimRepository {
  return {
    mine: () => notYet('claim_mine'),
    confirm: () => notYet('claim_confirm'),
    setStep: () => notYet('claim_set_step'),
    enrichment: () => notYet('enrichment_mine'),
    submitEnrichment: () => notYet('enrichment_submit'),
    skipEnrichment: () => notYet('enrichment_skip'),
  };
}
