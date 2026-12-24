import type { AuditRepository } from './auditRepository';
import type { AuthRepository } from './authRepository';
import type { ChapterRepository } from './chapterRepository';
import type { DuesRepository } from './duesRepository';
import type { EventRepository } from './eventRepository';
import type { HelpdeskRepository } from './helpdeskRepository';
import type { InvitationRepository } from './invitationRepository';
import type { LegalRepository } from './legalRepository';
import type { MemberRepository } from './memberRepository';
import type { NotificationRepository } from './notificationRepository';
import type { ChapterQuestionnaireRepository } from './chapterQuestionnaireRepository';
import type { OnboardingRepository } from './onboardingRepository';
import type { ClaimRepository } from './claimRepository';
import type { MinorRepository } from './minorRepository';
import type { PersonRepository } from './personRepository';
import type { PostRepository } from './postRepository';
import type { ResourceRepository } from './resourceRepository';
import type { RoleRepository } from './roleRepository';
import type { SignupRepository } from './signupRepository';
import type { SyncRepository } from './syncRepository';
import type { TourRepository } from './tourRepository';
import type { UsageRepository } from './usageRepository';
import type { TranslationRepository } from './translationRepository';
import type { VerificationRepository } from './verificationRepository';
import type { WaveRepository } from './waveRepository';

export type {
  AuditRepository,
  AuthRepository,
  ChapterQuestionnaireRepository,
  ChapterRepository,
  ClaimRepository,
  DuesRepository,
  EventRepository,
  HelpdeskRepository,
  InvitationRepository,
  LegalRepository,
  MemberRepository,
  MinorRepository,
  NotificationRepository,
  OnboardingRepository,
  PersonRepository,
  PostRepository,
  ResourceRepository,
  RoleRepository,
  SignupRepository,
  SyncRepository,
  TourRepository,
  UsageRepository,
  TranslationRepository,
  VerificationRepository,
  WaveRepository,
};

/** The complete data API. Mock and API implementations both satisfy this contract. */
export interface Repositories {
  auth: AuthRepository;
  members: MemberRepository;
  chapters: ChapterRepository;
  posts: PostRepository;
  events: EventRepository;
  resources: ResourceRepository;
  notifications: NotificationRepository;
  audit: AuditRepository;
  roles: RoleRepository;
  sync: SyncRepository;
  translations: TranslationRepository;
  signup: SignupRepository;
  verifications: VerificationRepository;
  invitations: InvitationRepository;
  onboarding: OnboardingRepository;
  chapterQuestionnaire: ChapterQuestionnaireRepository;
  helpdesk: HelpdeskRepository;
  /** The registry of people (M2d). */
  people: PersonRepository;
  waves: WaveRepository;
  claims: ClaimRepository;
  minors: MinorRepository;
  /** Accepting the current legal documents again (M2i). */
  legal: LegalRepository;
  /** Dues, payments, receipts and old debts (M2f). */
  dues: DuesRepository;
  /** Role tips after the first sign-in (M2g.10). */
  tours: TourRepository;
  /** Usage analytics (M2g.1, M2g.4). */
  usage: UsageRepository;
}
