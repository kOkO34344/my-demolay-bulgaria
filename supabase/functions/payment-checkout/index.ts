import { createPaymentProvider } from '../_shared/core/providers/payments.ts';
import type { RpcClient } from '../_shared/core/signupCounters.ts';
import { claimsVerifier, serviceClient, userClient } from '../_shared/deno/clients.ts';
import { paymentCheckoutHandler } from './flow.ts';

const env = Deno.env.toObject();

Deno.serve(
  paymentCheckoutHandler(env, {
    service: () => serviceClient(env) as unknown as RpcClient,
    user: (req) => userClient(req, env) as unknown as RpcClient,
    verify: claimsVerifier(env),
    provider: (config) => createPaymentProvider(config, { fetch: (url, init) => fetch(url, init) }),
  }),
);
