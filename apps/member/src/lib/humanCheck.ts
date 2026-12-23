import { env } from '@/lib/env';

/** True when this build has a Turnstile site key: the sign-up form then needs a token before it sends. */
export function humanCheckEnabled(): boolean {
  return env.turnstileSiteKey !== null;
}
