import { signupOptionsSchema } from '@db/contracts/accounts';
import {
  signupResendResponseSchema,
  signupRequestSchema,
  signupStartResponseSchema,
  signupVerifyResponseSchema,
  type SignupFunctionInput,
  type SignupRequest,
} from '@db/contracts/functions';

import { NotFoundError, ValidationError } from '@/data/errors';
import type { SignupRepository } from '@/data/repositories';
import type { SignupInput, SignupOptions, SignupTicket } from '@/domain';

import { isUuid } from '../dto';
import { invokeFunction } from '../functions';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * `+359 88 123 4567`, `00359881234567` and `0881234567` to `+359881234567` (E.164, what SQL and
 * GoTrue accept). The app is for Bulgaria, so a number with a single leading zero is Bulgarian.
 * Anything else is passed on as typed, and SQL answers with the phone format message.
 */
export function normalizePhone(value: string): string {
  const trimmed = value.trim();
  const compact = trimmed.replace(/[\s()-]/g, '');
  if (compact.startsWith('+')) return compact;
  if (compact.startsWith('00')) return `+${compact.slice(2)}`;
  if (/^0[1-9]/.test(compact)) return `+359${compact.slice(1)}`;
  return compact;
}

/** The body of `signup` / `start`: what `signupFunctionInputSchema` allows and nothing else. */
function startBody(input: SignupInput): SignupFunctionInput {
  return {
    memberType: input.memberType,
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    phone: normalizePhone(input.phone),
    birthDate: input.birthDate,
    chapterId: input.chapterId,
    demId: input.demId,
    childDemId: input.childDemId,
    password: input.password,
    consents: {
      privacy: input.consents.privacy,
      terms: input.consents.terms,
      photo: input.consents.photo,
    },
    invitationToken: input.invitationToken ?? null,
    ...(input.language ? { language: input.language } : {}),
  };
}

/**
 * Supabase implementation of `SignupRepository` (M4a.11). `options` is an anonymous RPC; the other
 * three go through the `signup` edge function (the codes and their hashes live there; the
 * browser never sees a code). Without the function the call is `ApiUnavailableError('signup')`
 * and the screen says signup is not connected yet.
 */
export function createSupabaseSignupRepository(deps: SupabaseDeps): SignupRepository {
  /** Where each signup's codes went, for the ticket of a resend (the function answers only times). */
  const sentTo = new Map<string, { email: string; phone: string }>();

  const call = <T>(body: SignupRequest, schema: Parameters<typeof invokeFunction<T>>[3]) =>
    invokeFunction(deps, 'signup', signupRequestSchema.parse(body), schema);

  return {
    async options() {
      const dto = await callRpc(deps, 'signup_options', {}, { contract: signupOptionsSchema });
      return dto as SignupOptions;
    },

    async start(input) {
      const body = startBody(input);
      const answer = await call({ action: 'start', input: body }, signupStartResponseSchema);
      const target = { email: body.email.trim().toLowerCase(), phone: body.phone };
      sentTo.set(answer.signupId, target);
      return {
        signupId: answer.signupId,
        ...target,
        delivery: 'email_sms',
        expiresAt: answer.expiresAt,
      };
    },

    async resend(signupId) {
      if (!isUuid(signupId)) throw new NotFoundError('signup', signupId);
      const answer = await call({ action: 'resend', signupId }, signupResendResponseSchema);
      const target = sentTo.get(signupId) ?? { email: '', phone: '' };
      const ticket: SignupTicket = {
        signupId,
        ...target,
        delivery: 'email_sms',
        expiresAt: answer.expiresAt,
      };
      return ticket;
    },

    async verify(input) {
      if (!isUuid(input.signupId)) throw new NotFoundError('signup', input.signupId);
      const answer = await call(
        {
          action: 'verify',
          signupId: input.signupId,
          emailCode: input.emailCode,
          phoneCode: input.phoneCode,
        },
        signupVerifyResponseSchema,
      );
      if (answer.verified) {
        sentTo.delete(input.signupId);
        return { status: answer.status };
      }
      // A wrong code is an answer, not a failure (SQL must keep the attempt counter).
      if (answer.error === 'signup.errors.tooManyAttempts') {
        sentTo.delete(input.signupId);
        throw new ValidationError({}, 'signup.errors.tooManyAttempts');
      }
      throw answer.field
        ? new ValidationError({ [answer.field]: 'signup.errors.wrongCode' })
        : new ValidationError({}, 'signup.errors.wrongCode');
    },
  };
}
