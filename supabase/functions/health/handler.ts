/**
 * `GET health`: `{ok}` for anyone; with the cron key also the environment, the provider kinds, the
 * version and a keyed tag of the client address. 503 when production is unsafely configured. No
 * secret is ever printed.
 */
import type { HealthResponse } from '../../contracts/functions.ts';
import { assertProductionSafe, type Config } from '../_shared/core/config.ts';
import { addressTag } from '../_shared/core/log.ts';
import { clientIp, hasCronKey } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';

export function healthHandler(env: Env, write?: (line: string) => void) {
  return handle(
    { name: 'health', methods: ['GET'], origins: allowedOrigins(env), ...(write && { write }) },
    async ({ req, log }) => {
      let config: Config;
      try {
        config = loadConfig(env);
      } catch {
        log.error('configuration_invalid');
        return Response.json({ ok: false } satisfies HealthResponse, { status: 503 });
      }
      let ok = true;
      try {
        assertProductionSafe(config);
      } catch {
        ok = false;
        log.error('configuration_unsafe');
      }
      const body: HealthResponse = { ok };
      if (hasCronKey(req, config)) {
        const ip = clientIp(req, env);
        body.env = config.DM_ENV;
        body.providers = {
          email: config.EMAIL_PROVIDER,
          sms: config.SMS_PROVIDER,
          payments: config.PAYMENTS_PROVIDER,
        };
        body.version = env.DM_VERSION || 'dev';
        body.clientIpTag =
          ip && config.CODE_HMAC_PEPPER ? await addressTag(config.CODE_HMAC_PEPPER, ip) : null;
      }
      return Response.json(body, { status: ok ? 200 : 503 });
    },
  );
}
