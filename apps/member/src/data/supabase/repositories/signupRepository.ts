import {
  signupResendResponseSchema,
  signupStartResponseSchema,
  signupVerifyResponseSchema,
} from '@db/contracts/functions';
import { signupOptionsSchema } from '@db/contracts/accounts';

import { NotFoundError, ValidationError } from '@/data/errors';
import type { SignupRepository } from '@/data/repositories';
import type { SignupTicket } from '@/domain';

import { isUuid } from '../dto';
import { invokeFunction } from '../functions';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `SignupRepository` (M4a.11). `options` is the anonymous RPC; the rest
 * go through the Edge Function `signup` (M4b implements it; until then `invokeFunction` throws
 * `ApiUnavailableError('signup')` and the screen shows "not connected yet"). The function answers
 * no codes: they are sent by email and SMS. The ticket's email and phone are the ones just typed,
 * kept in memory (never stored) so a resend can show them again.
 */
export function createSupabaseSignupRepository(deps: SupabaseDeps): SignupRepository {
  const contacts = new Map<string, { email: string; phone: string }>();

  const ticket = (signupId: string, expiresAt: string): SignupTicket => ({
    signupId,
    email: contacts.get(signupId)?.email ?? '',
    phone: contacts.get(signupId)?.phone ?? '',
    delivery: 'email_sms',
    expiresAt,
  });

  return {
    async options() {
      const dto = await callRpc(deps, 'signup_options', {}, { contract: signupOptionsSchema });
      return dto;
    },

    async start(input) {
      const result = await invokeFunction(
        deps,
        'signup',
        {
          action: 'start',
          input: {
            memberType: input.memberType,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            phone: input.phone,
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
          },
        },
        signupStartResponseSchema,
      );
      contacts.set(result.signupId, { email: input.email, phone: input.phone });
      return ticket(result.signupId, result.expiresAt);
    },

    async resend(signupId) {
      if (!isUuid(signupId)) throw new NotFoundError('signup', signupId);
      const result = await invokeFunction(
        deps,
        'signup',
        { action: 'resend', signupId },
        signupResendResponseSchema,
      );
      return ticket(signupId, result.expiresAt);
    },

    async verify(input) {
      if (!isUuid(input.signupId)) throw new NotFoundError('signup', input.signupId);
      const result = await invokeFunction(
        deps,
        'signup',
        {
          action: 'verify',
          signupId: input.signupId,
          emailCode: input.emailCode,
          phoneCode: input.phoneCode,
        },
        signupVerifyResponseSchema,
      );
      if (result.verified) {
        contacts.delete(input.signupId);
        return { status: result.status };
      }
      // The fifth wrong attempt deletes the draft: the same error the mock throws.
      if (result.error === 'signup.errors.tooManyAttempts') {
        contacts.delete(input.signupId);
        throw new ValidationError({}, 'signup.errors.tooManyAttempts');
      }
      if (result.field) throw new ValidationError({ [result.field]: 'signup.errors.wrongCode' });
      throw new ValidationError({}, 'signup.errors.wrongCode');
    },
  };
}
