/**
 * `GET dev-sink`: the messages that were not really sent, for the owner and testers, behind the sink
 * token. It answers nothing in production, even if deployed there.
 */
import { devSinkQuerySchema, type DevSinkResponse } from '../../contracts/functions.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError } from '../_shared/core/errors.ts';
import { normalizeRecipient } from '../_shared/core/providers/recipient.ts';
import type { SinkStore } from '../_shared/core/providers/types.ts';
import { requireSinkToken } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export function devSinkHandler(env: Env, store: () => SinkStore, write?: (line: string) => void) {
  return handle(
    { name: 'dev-sink', methods: ['GET'], origins: allowedOrigins(env), ...(write && { write }) },
    async ({ req }) => {
      let config: Config;
      try {
        config = loadConfig(env);
      } catch {
        throw new EdgeError('edgeErrors.errors.notConfigured', 503);
      }
      if (config.DM_ENV === 'production') {
        throw new EdgeError('edgeErrors.errors.notFound', 404);
      }
      requireSinkToken(req, config);

      const params = Object.fromEntries(new URL(req.url).searchParams);
      if (Number(params.limit) > MAX_LIMIT) params.limit = String(MAX_LIMIT);
      const query = devSinkQuerySchema.safeParse(params);
      if (!query.success) throw new EdgeError('edgeErrors.errors.invalidRequest', 422);

      const { to, since, limit = DEFAULT_LIMIT } = query.data;
      const items = await store().list({
        to: to === undefined ? undefined : normalizeRecipient(to),
        since,
        limit,
      });
      return { items } satisfies DevSinkResponse;
    },
  );
}
