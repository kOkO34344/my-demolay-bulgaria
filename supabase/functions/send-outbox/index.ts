import { createProviders } from '../_shared/core/providers/factory.ts';
import { serviceClient } from '../_shared/deno/clients.ts';
import { smtpConnect } from '../_shared/deno/smtpConnect.ts';
import { postgresSink } from '../_shared/deno/postgresSink.ts';
import { sendOutboxHandler } from './handler.ts';

const env = Deno.env.toObject();

Deno.serve(
  sendOutboxHandler(env, (config) => ({
    database: serviceClient(env),
    emailProvider: createProviders(config, {
      fetch: (url, init) => fetch(url, init),
      smtpConnect,
      sinkStore: postgresSink(env.SUPABASE_DB_URL),
    }).email,
  })),
);
