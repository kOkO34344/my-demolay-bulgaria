import type { ID } from '@/domain';
import type { MinorDecisionInput, MinorReviewItem } from '@/domain/types/people';

/**
 * Review of a minor and the parent together (M2d.8). Needs `account.verify` over **both**
 * chapters (M3 decision 17). Contract of `minor_review_list`, `minor_review_decide`,
 * `parent_link_add` and `parent_consent_give`.
 */
export interface MinorRepository {
  /** Pending minors with their pending or active parent account: ages as numbers, the parent's email domain only. */
  list(): Promise<MinorReviewItem[]>;
  /** Approve activates both accounts in one step and links them; reject needs a reason and ends both signups. */
  decide(input: MinorDecisionInput): Promise<MinorReviewItem>;
  /** Links an existing parent account to a second child (siblings sharing a parent email); audited `parent.linked`. */
  linkParent(parentId: ID, childId: ID): Promise<void>;
  /** The linked parent records the three consents for a child under 14; audited `parent.consent_given`. */
  giveParentConsent(childId: ID): Promise<void>;
}
