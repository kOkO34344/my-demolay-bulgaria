import type { RpcClient } from '../_shared/core/signupCounters.ts';
import { claimsVerifier, serviceClient, userClient } from '../_shared/deno/clients.ts';
import { resourceDownloadHandler, type ServiceClient } from './flow.ts';

const env = Deno.env.toObject();

Deno.serve(
  resourceDownloadHandler(env, {
    service: () => serviceClient(env) as unknown as ServiceClient,
    user: (req) => userClient(req, env) as unknown as RpcClient,
    verify: claimsVerifier(env),
  }),
);
