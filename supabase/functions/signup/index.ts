import { createProviders } from '../_shared/core/providers/factory.ts';
import { serviceClient } from '../_shared/deno/clients.ts';
import { smtpConnect } from '../_shared/deno/smtpConnect.ts';
import { postgresSink } from '../_shared/deno/postgresSink.ts';
import { signupHandler, type SignupService } from './flow.ts';

const env = Deno.env.toObject();

Deno.serve(
  signupHandler(env, {
    service: () => serviceClient(env) as unknown as SignupService,
    providers: (config) =>
      createProviders(config, { fetch, smtpConnect, sinkStore: postgresSink(env.SUPABASE_DB_URL) }),
  }),
);
