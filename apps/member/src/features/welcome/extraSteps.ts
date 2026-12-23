import type { ComponentType } from 'react';

import type { CurrentMember, Permission } from '@/domain';

/**
 * The extension point for steps that other specs add to the wizard (M2d.5 §4b). Empty in M2d: the
 * chapter step of M2e.5 is added with one import line here. The only id the database accepts besides
 * the five stored steps is `chapter`.
 */
export interface WelcomeExtraStep {
  id: 'chapter';
  /** The step it follows. */
  after: 'enrichment';
  applies(context: { member: CurrentMember; permissions: readonly Permission[] }): boolean;
  Component: ComponentType<{ onDone: () => void; onLater: () => void }>;
}

export const EXTRA_WELCOME_STEPS: WelcomeExtraStep[] = [];
