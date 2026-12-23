import { createProviders } from '../_shared/core/providers/factory.ts';
import { serviceClient } from '../_shared/deno/clients.ts';
import { smtpConnect } from '../_shared/deno/smtpConnect.ts';
import { postgresSink } from '../_shared/deno/postgresSink.ts';
import { sendEmailHandler } from './handler.ts';

const env = Deno.env.toObject();

Deno.serve(
  sendEmailHandler(env, {
    rpc: (name, args) => serviceClient(env).rpc(name, args),
    providers: (config) =>
      createProviders(config, {
        fetch: (url, init) => fetch(url, init),
        // Less than GoTrue's five seconds, with room for the database calls.
        timeoutMs: 3000,
        smtpConnect,
        sinkStore: postgresSink(),
      }),
  }),
);
