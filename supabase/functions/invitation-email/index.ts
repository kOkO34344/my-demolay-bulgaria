import { createProviders } from '../_shared/core/providers/factory.ts';
import type { RpcClient } from '../_shared/core/signupCounters.ts';
import { claimsVerifier, serviceClient, userClient } from '../_shared/deno/clients.ts';
import { smtpConnect } from '../_shared/deno/smtpConnect.ts';
import { postgresSink } from '../_shared/deno/postgresSink.ts';
import { invitationEmailHandler } from './flow.ts';

const env = Deno.env.toObject();

Deno.serve(
  invitationEmailHandler(env, {
    service: () => serviceClient(env) as unknown as RpcClient,
    user: (req) => userClient(req, env) as unknown as RpcClient,
    verify: claimsVerifier(env),
    providers: (config) =>
      createProviders(config, { fetch, smtpConnect, sinkStore: postgresSink(env.SUPABASE_DB_URL) }),
  }),
);
