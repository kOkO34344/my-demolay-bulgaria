import { createPaymentProvider } from '../_shared/core/providers/payments.ts';
import type { RpcClient } from '../_shared/core/signupCounters.ts';
import { serviceClient } from '../_shared/deno/clients.ts';
import { paymentWebhookHandler } from './handler.ts';

const env = Deno.env.toObject();

Deno.serve(
  paymentWebhookHandler(env, {
    service: () => serviceClient(env) as unknown as RpcClient,
    provider: (config) => createPaymentProvider(config, { fetch: (url, init) => fetch(url, init) }),
  }),
);
