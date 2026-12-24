import type { Repositories } from '@/data/repositories';
import { env } from '@/lib/env';

import { createSupabaseClient, createSwitchableStorage } from './client';
import { createSupabaseAuditRepository } from './repositories/auditRepository';
import { createSupabaseAuthRepository } from './repositories/authRepository';
import { createSupabaseChapterRepository } from './repositories/chapterRepository';
import { createSupabaseChapterSetupRepository } from './repositories/chapterSetupRepository';
import { createSupabaseDuesRepository } from './repositories/duesRepository';
import { createSupabaseEventRepository } from './repositories/eventRepository';
import { createSupabaseClaimRepository } from './repositories/claimRepository';
import { createSupabaseHelpdeskRepository } from './repositories/helpdeskRepository';
import { createSupabaseInvitationRepository } from './repositories/invitationRepository';
import { createSupabaseLegalRepository } from './repositories/legalRepository';
import { createSupabaseMemberRepository } from './repositories/memberRepository';
import { createSupabaseMinorRepository } from './repositories/minorRepository';
import { createSupabaseMinutesRepository } from './repositories/minutesRepository';
import { createSupabaseNotificationRepository } from './repositories/notificationRepository';
import { createSupabaseChapterQuestionnaireRepository } from './repositories/chapterQuestionnaireRepository';
import { createSupabaseOfficeRepository } from './repositories/officeRepository';
import { createSupabaseOnboardingRepository } from './repositories/onboardingRepository';
import { createSupabasePersonRepository } from './repositories/personRepository';
import { createSupabasePostRepository } from './repositories/postRepository';
import { createSupabaseResourceRepository } from './repositories/resourceRepository';
import { createSupabaseRoleRepository } from './repositories/roleRepository';
import { createSupabaseSignupRepository } from './repositories/signupRepository';
import { createSupabaseSyncRepository } from './repositories/syncRepository';
import { createSupabaseTourRepository } from './repositories/tourRepository';
import { createSupabaseTranslationRepository } from './repositories/translationRepository';
import { createSupabaseVerificationRepository } from './repositories/verificationRepository';
import { createSupabaseWaveRepository } from './repositories/waveRepository';
import type { SupabaseDeps } from './rpc';
import { createUrlSigner } from './storage';

/**
 * The adapter's dependencies from the app environment: one client with the switchable session
 * storage, the flags, and the signed-URL signer. Only the publishable key is ever read here.
 */
export function createDeps(): SupabaseDeps {
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(env, { storage });
  return {
    client,
    env: { contractCheck: env.contractCheck, functionsEnabled: env.functionsEnabled },
    storage,
    signer: createUrlSigner(client),
  };
}

/** All 27 repositories on one set of dependencies. */
export function createSupabaseRepositories(deps: SupabaseDeps = createDeps()): Repositories {
  return {
    auth: createSupabaseAuthRepository(deps),
    members: createSupabaseMemberRepository(deps),
    chapters: createSupabaseChapterRepository(deps),
    posts: createSupabasePostRepository(deps),
    events: createSupabaseEventRepository(deps),
    resources: createSupabaseResourceRepository(deps),
    notifications: createSupabaseNotificationRepository(deps),
    audit: createSupabaseAuditRepository(deps),
    roles: createSupabaseRoleRepository(deps),
    sync: createSupabaseSyncRepository(deps),
    translations: createSupabaseTranslationRepository(deps),
    signup: createSupabaseSignupRepository(deps),
    verifications: createSupabaseVerificationRepository(deps),
    invitations: createSupabaseInvitationRepository(deps),
    onboarding: createSupabaseOnboardingRepository(deps),
    chapterQuestionnaire: createSupabaseChapterQuestionnaireRepository(deps),
    helpdesk: createSupabaseHelpdeskRepository(deps),
    people: createSupabasePersonRepository(deps),
    waves: createSupabaseWaveRepository(deps),
    claims: createSupabaseClaimRepository(deps),
    minors: createSupabaseMinorRepository(deps),
    legal: createSupabaseLegalRepository(deps),
    dues: createSupabaseDuesRepository(deps),
    tours: createSupabaseTourRepository(deps),
    offices: createSupabaseOfficeRepository(deps),
    minutes: createSupabaseMinutesRepository(deps),
    chapterSetup: createSupabaseChapterSetupRepository(deps),
  };
}
