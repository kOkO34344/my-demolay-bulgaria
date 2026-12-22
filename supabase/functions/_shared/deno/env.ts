/** The configuration of the running function, from its environment. */
import { parseConfig, type Config } from '../core/config.ts';

export type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = Deno.env.toObject()): Config {
  return parseConfig(env);
}

/** The allowed origins, read on their own so CORS works even when the rest is mis-configured. */
export function allowedOrigins(env: Env): string[] {
  return (env.APP_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
