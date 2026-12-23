/**
 * `POST send-email`: GoTrue's mail hook. It verifies the Standard Webhooks signature, takes the
 * daily email budget and sends the code in the member's language. No retry: GoTrue waits five
 * seconds, and the user can ask again (decision 8). No address or code is ever logged.
 */
import { sendEmailHookSchema } from '../../contracts/functions.ts';
import { authEmailMessages, isUnusedCode } from '../_shared/core/authEmail.ts';
import {
  HOOK_KEYS,
  HookRefusal,
  memberLanguage,
  readHook,
  runHook,
  takeBudget,
  type Rpc,
} from '../_shared/core/authHook.ts';
import type { Config } from '../_shared/core/config.ts';
import type { Providers } from '../_shared/core/providers/factory.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';
import { renderAuthEmail } from './render.ts';

export interface HookDeps {
  rpc: Rpc;
  providers(config: Config): Providers;
  now?: () => Date;
  write?: (line: string) => void;
}

export function sendEmailHandler(env: Env, deps: HookDeps) {
  const { write } = deps;
  return handle(
    {
      name: 'send-email',
      methods: ['POST'],
      origins: allowedOrigins(env),
      ...(write && { write }),
    },
    ({ req, rawBody, log }) =>
      runHook(log, async () => {
        const config = loadConfig(env);
        const { id, payload } = await readHook({
          secret: config.SEND_EMAIL_HOOK_SECRET,
          headers: req.headers,
          body: rawBody,
          schema: sendEmailHookSchema,
          now: deps.now,
        });
        if (isUnusedCode(payload.email_data.email_action_type)) {
          log.warn('unused_code_ignored');
          return;
        }
        const messages = authEmailMessages(payload);
        if (!messages) throw new HookRefusal(500, HOOK_KEYS.deliveryFailed);
        if (messages.length === 0) {
          log.warn('notification_ignored');
          return;
        }
        if (!config.CODE_HMAC_PEPPER) throw new Error('CODE_HMAC_PEPPER is not set');
        const { email } = deps.providers(config);
        const language = await memberLanguage(deps.rpc, payload.user.id, log);

        // Every budget first, then send: a change of address is never half announced.
        for (let i = 0; i < messages.length; i += 1) {
          const allowed = await takeBudget(deps.rpc, config.CODE_HMAC_PEPPER, {
            kind: 'email_day_total',
            subject: 'all',
            max: config.EMAIL_DAILY_MAX,
            unit: 'day',
          });
          if (!allowed) throw new HookRefusal(503, HOOK_KEYS.rateLimited);
        }

        const results = await Promise.all(
          messages.map((message) => {
            // One key per message: a shared one would make the provider drop the second email.
            const suffix = messages.length > 1 ? `:${message.template}` : '';
            return email.send({
              to: message.to,
              ...renderAuthEmail(message, language),
              idempotencyKey: `hook:${id}${suffix}`,
            });
          }),
        );
        const failed = results.find((result) => !result.ok);
        if (failed && !failed.ok) {
          log.warn('delivery_failed', { reason: failed.error.code });
          throw new HookRefusal(503, HOOK_KEYS.deliveryFailed);
        }
      }),
  );
}
