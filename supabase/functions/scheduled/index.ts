import { createProviders } from '../_shared/core/providers/factory.ts';
import { serviceClient } from '../_shared/deno/clients.ts';
import { postgresSink } from '../_shared/deno/postgresSink.ts';
import { scheduledHandler } from './handler.ts';
import type { Database } from './jobs/types.ts';

const env = Deno.env.toObject();

Deno.serve(
  scheduledHandler(env, (config) => ({
    database: serviceClient(env) as unknown as Database,
    emailProvider: createProviders(config, {
      fetch: (url, init) => fetch(url, init),
      sinkStore: postgresSink(env.SUPABASE_DB_URL),
    }).email,
  })),
);
