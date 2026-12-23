import type { RpcClient } from '../_shared/core/signupCounters.ts';
import { claimsVerifier, serviceClient, userClient } from '../_shared/deno/clients.ts';
import { jsquashCodecs } from './codecs.ts';
import { avatarResizeHandler, type StorageClient } from './flow.ts';

const env = Deno.env.toObject();

Deno.serve(
  avatarResizeHandler(env, {
    service: () => serviceClient(env) as unknown as RpcClient & StorageClient,
    user: (req) => userClient(req, env) as unknown as StorageClient,
    codecs: jsquashCodecs,
    verify: claimsVerifier(env),
  }),
);
