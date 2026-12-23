import { createProviders } from '../_shared/core/providers/factory.ts';
import { claimsVerifier, serviceClient, userClient } from '../_shared/deno/clients.ts';
import { postgresSink } from '../_shared/deno/postgresSink.ts';
import { smtpConnect } from '../_shared/deno/smtpConnect.ts';
import { claimSendHandler, type ServiceDb } from './flow.ts';
import type { RpcClient } from '../_shared/core/signupCounters.ts';

const env = Deno.env.toObject();

Deno.serve(
  claimSendHandler(env, {
    service: () => serviceClient(env) as unknown as ServiceDb,
    user: (req) => userClient(req, env) as unknown as RpcClient,
    verify: claimsVerifier(env),
    providers: (config) =>
      createProviders(config, {
        fetch,
        smtpConnect,
        sinkStore: postgresSink(env.SUPABASE_DB_URL),
      }),
  }),
);
