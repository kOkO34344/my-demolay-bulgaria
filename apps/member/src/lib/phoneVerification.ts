import { env } from './env';

/**
 * Whether a phone number is confirmed with an SMS code. One reader for the whole UI (`env`, from
 * `VITE_PHONE_VERIFICATION`); off at launch, when only the email code confirms an identity and the
 * number is saved unverified (DECISIONS 2026-12-23).
 */
export function phoneVerificationOn(): boolean {
  return env.phoneVerification;
}
