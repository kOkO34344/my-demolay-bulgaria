import type { MinorRepository } from '@/data/repositories';

import { notYet } from '../notYet';
import type { SupabaseDeps } from '../rpc';

/** Stub (M2d.2): M2d.9 maps the methods to `minor_review_list`, `minor_review_decide`, `parent_link_add` and `parent_consent_give`. */
export function createSupabaseMinorRepository(_deps: SupabaseDeps): MinorRepository {
  return {
    list: () => notYet('minor_review_list'),
    decide: () => notYet('minor_review_decide'),
    linkParent: () => notYet('parent_link_add'),
    giveParentConsent: () => notYet('parent_consent_give'),
  };
}
