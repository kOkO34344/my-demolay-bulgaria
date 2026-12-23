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
import type { SignupInput, SignupTicket } from '@/domain';

import { isUuid } from '../dto';
import { normalizePhone } from '../phone';
import { invokeFunction } from '../functions';
import { callRpc, type SupabaseDeps } from '../rpc';

/** Kept for existing imports; the helper lives in `../phone`. */
export { normalizePhone };

/** The body of `signup` / `start`: what `signupFunctionInputSchema` allows and nothing else. */
function startBody(
  input: SignupInput,
  consentVersions: SignupFunctionInput['consentVersions'],
): SignupFunctionInput {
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
    consentVersions,
    invitationToken: input.invitationToken ?? null,
    ...(input.language ? { language: input.language } : {}),
    // A minor's claim only: SQL requires it below 18 and refuses the child's own address.
    ...(input.parentEmail?.trim() ? { parentEmail: input.parentEmail.trim() } : {}),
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
  /** The consent versions of the last `signup_options` answer: what the person was shown and signed. */
  let shownVersions: SignupFunctionInput['consentVersions'] | null = null;
  const sentTo = new Map<string, { email: string; phone: string }>();

  const call = <T>(body: SignupRequest, schema: Parameters<typeof invokeFunction<T>>[3]) =>
    invokeFunction(deps, 'signup', signupRequestSchema.parse(body), schema);

  const loadOptions = async () => {
    const dto = await callRpc(deps, 'signup_options', {}, { contract: signupOptionsSchema });
    shownVersions = dto.consentVersions;
    return dto;
  };

  return {
    options: loadOptions,

    async start(input, humanToken) {
      // The versions the form was rendered with, never the ones that are current now: a document
      // changed in between must be refused by SQL (consentRequired), not signed unseen. Only when the
      // form never loaded the options is the current answer used.
      const versions = shownVersions ?? (await loadOptions()).consentVersions;
      const body = startBody(input, versions);
      const answer = await call(
        { action: 'start', input: body, ...(humanToken ? { turnstileToken: humanToken } : {}) },
        signupStartResponseSchema,
      );
      const target = { email: body.email.trim().toLowerCase(), phone: body.phone };
      sentTo.set(answer.signupId, target);
      return {
        signupId: answer.signupId,
        ...target,
        delivery: 'email_sms',
        phoneCode: answer.phoneCode,
        expiresAt: answer.expiresAt,
      };
    },

    async resend(signupId, humanToken) {
      if (!isUuid(signupId)) throw new NotFoundError('signup', signupId);
      const answer = await call(
        { action: 'resend', signupId, ...(humanToken ? { turnstileToken: humanToken } : {}) },
        signupResendResponseSchema,
      );
      const target = sentTo.get(signupId) ?? { email: '', phone: '' };
      const ticket: SignupTicket = {
        signupId,
        ...target,
        delivery: 'email_sms',
        phoneCode: answer.phoneCode,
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
          ...(input.phoneCode ? { phoneCode: input.phoneCode } : {}),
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
