/**
 * `POST send-sms`: GoTrue's SMS hook (the phone change code). It verifies the signature, applies the
 * kill switch, the per-number limit and the account's daily budget (never the anonymous signup lane)
 * and sends one short text in the member's language. No number or code is ever logged.
 */
import { sendSmsHookSchema } from '../../contracts/functions.ts';
import {
  HOOK_KEYS,
  HookRefusal,
  memberLanguage,
  readHook,
  runHook,
  takeBudget,
  type Budget,
  type Rpc,
} from '../_shared/core/authHook.ts';
import type { Config } from '../_shared/core/config.ts';
import type { Providers } from '../_shared/core/providers/factory.ts';
import { renderSystem } from '../_shared/core/templates.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';

export interface HookDeps {
  rpc: Rpc;
  providers(config: Config): Providers;
  now?: () => Date;
  write?: (line: string) => void;
}

export function sendSmsHandler(env: Env, deps: HookDeps) {
  const { write } = deps;
  return handle(
    { name: 'send-sms', methods: ['POST'], origins: allowedOrigins(env), ...(write && { write }) },
    ({ req, rawBody, log }) =>
      runHook(log, async () => {
        const config = loadConfig(env);
        const { id, payload } = await readHook({
          secret: config.SEND_SMS_HOOK_SECRET,
          headers: req.headers,
          body: rawBody,
          schema: sendSmsHookSchema,
          now: deps.now,
        });
        if (!config.SMS_ENABLED) throw new HookRefusal(429, HOOK_KEYS.smsBudget);
        if (!config.CODE_HMAC_PEPPER) throw new Error('CODE_HMAC_PEPPER is not set');
        const { sms } = deps.providers(config);
        // GoTrue sends the digits only; SQL and the signup function hold E.164 with the plus.
        const to = `+${payload.sms.phone.replace(/\D/g, '')}`;
        const budgets: Budget[] = [
          { kind: 'sms_number', subject: to, max: config.SMS_PER_NUMBER_PER_HOUR, unit: 'hour' },
          {
            kind: 'sms_day_account',
            subject: 'all',
            max: config.SMS_DAILY_MAX_ACCOUNT,
            unit: 'day',
          },
        ];
        // In this order: a number over its limit takes nothing from the shared day budget.
        for (const budget of budgets) {
          if (!(await takeBudget(deps.rpc, config.CODE_HMAC_PEPPER, budget))) {
            throw new HookRefusal(429, HOOK_KEYS.smsBudget);
          }
        }
        const language = await memberLanguage(deps.rpc, payload.user.id, log);
        const { text } = renderSystem('auth.phoneChange.sms', language, {
          code: payload.sms.otp,
          minutes: config.SMS_CODE_MINUTES,
        });
        const result = await sms.send({ to, text, idempotencyKey: `hook:${id}` });
        if (!result.ok) {
          log.warn('delivery_failed', { reason: result.error.code });
          throw new HookRefusal(503, HOOK_KEYS.deliveryFailed);
        }
      }),
  );
}
