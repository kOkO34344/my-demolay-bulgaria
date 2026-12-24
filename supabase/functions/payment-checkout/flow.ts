/**
 * `POST payment-checkout` (signed-in payer, M2f.5). The app has already prepared the card payment
 * with `dues_checkout_prepare`, which computed the amount in SQL; it sends only the session id.
 * The function reads the session back with the caller's own token (`dues_checkout_session`: only
 * the account that prepared it, only while it is pending), asks the provider for the hosted page
 * and attaches the provider's session id with the service key. It never takes an amount from the
 * client and never sees card data.
 */
import {
  paymentCheckoutRequestSchema,
  type PaymentCheckoutResponse,
} from '../../contracts/functions.ts';
import { duesCheckoutSessionSchema } from '../../contracts/dues.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError } from '../_shared/core/errors.ts';
import { providerDisabled, type PaymentProvider } from '../_shared/core/providers/payments.ts';
import { callRpc, takeCounter, type RpcClient } from '../_shared/core/signupCounters.ts';
import { requireUser, type ClaimsVerifier } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';

/** Starts per account and hour: a page reload or two, never a flood of provider sessions. */
export const CHECKOUTS_PER_HOUR = 20;
/** Stripe refuses a hosted page that expires sooner than 30 minutes or later than 24 hours. */
const MIN_LIFETIME_S = 31 * 60;
const MAX_LIFETIME_S = 24 * 60 * 60 - 60;

export interface CheckoutDeps {
  /** The service client: the rate limit and `service_dues_session_attach`. */
  service: () => RpcClient;
  /** Acts as the caller, so SQL decides whose session it is. */
  user: (req: Request) => RpcClient;
  verify: ClaimsVerifier;
  provider: (config: Config) => PaymentProvider;
  now?: () => number;
  write?: (line: string) => void;
}

/** Where the hosted page sends the payer back: the payer page of the person, built from APP_ORIGINS only. */
export function returnUrls(
  config: Pick<Config, 'appBaseUrl'>,
  session: { sessionId: string; personId: string; ledger: 'current' | 'legacy' },
): { successUrl: string; cancelUrl: string } {
  const page = (outcome: 'success' | 'cancelled') => {
    const url = new URL(session.ledger === 'legacy' ? '/dues/old' : '/dues', config.appBaseUrl);
    url.searchParams.set('person', session.personId);
    url.searchParams.set('checkout', outcome);
    url.searchParams.set('session', session.sessionId);
    return url.toString();
  };
  return { successUrl: page('success'), cancelUrl: page('cancelled') };
}

export function paymentCheckoutHandler(env: Env, deps: CheckoutDeps) {
  const now = deps.now ?? Date.now;
  return handle(
    {
      name: 'payment-checkout',
      methods: ['POST'],
      origins: allowedOrigins(env),
      schema: paymentCheckoutRequestSchema,
      ...(deps.write && { write: deps.write }),
    },
    async ({ req, body, log }): Promise<PaymentCheckoutResponse> => {
      const { userId } = await requireUser(req, deps.verify);
      const notConfigured = new EdgeError('edgeErrors.errors.notConfigured', 503);
      let config: Config;
      let provider: PaymentProvider;
      try {
        config = loadConfig(env);
        provider = deps.provider(config);
      } catch {
        log.error('configuration_invalid');
        throw notConfigured;
      }
      if (!provider.enabled) throw providerDisabled();
      const pepper = config.CODE_HMAC_PEPPER;
      if (!pepper) throw notConfigured;
      const service = deps.service();
      await takeCounter(
        service,
        pepper,
        { kind: 'checkout', subject: userId, max: CHECKOUTS_PER_HOUR, unit: 'hour' },
        now,
      );

      const parsed = duesCheckoutSessionSchema.safeParse(
        await callRpc(deps.user(req), 'dues_checkout_session', { p_session: body.sessionId }),
      );
      if (!parsed.success) {
        log.error('session_unexpected');
        throw new EdgeError('edgeErrors.errors.serverError', 500);
      }
      const session = parsed.data;
      const nowS = Math.floor(now() / 1000);
      const expiresS = Math.floor(Date.parse(session.expiresAt) / 1000);
      if (!(expiresS - nowS >= MIN_LIFETIME_S)) {
        // Too little time left for a hosted page: the app prepares a new session.
        throw new EdgeError('dues.errors.sessionState', 409);
      }

      const checkout = await provider.createCheckout({
        sessionId: session.sessionId,
        amountCents: session.amountCents,
        currency: session.currency,
        reference: session.reference,
        description:
          session.ledger === 'legacy'
            ? `Стари задължения / Old debts ${session.reference}`
            : `Членски внос / Membership dues ${session.reference}`,
        ...returnUrls(config, session),
        expiresAt: Math.min(expiresS, nowS + MAX_LIFETIME_S),
      });
      await callRpc(service, 'service_dues_session_attach', {
        p_session: session.sessionId,
        p_provider_session_id: checkout.providerSessionId,
      });
      log.info('checkout_started', { sessionId: session.sessionId, provider: provider.name });
      return { url: checkout.url };
    },
  );
}
