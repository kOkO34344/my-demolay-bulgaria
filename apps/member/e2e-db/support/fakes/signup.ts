import { createHmac, randomInt } from 'node:crypto';

import type { BrowserContext } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { signupRequestSchema } from '../../../../../supabase/contracts/functions';

import { adminClient } from '../../../src/test/stack/client';
import { stackEnv } from '../../../src/test/stack/env';
import { installFunctionFake, type FunctionFakeResult } from '../functions';

/**
 * Test-side stand-in for the `signup` edge function (the local stack runs no edge runtime; M4b
 * implements the real one and deletes this). It does what the contract in
 * `supabase/contracts/functions.ts` and "Function contracts handed to M4b" (docs/milestones/M4a.md)
 * say the function does, with test material, so the database half is real:
 *
 * - `start` validates the body against the strict request schema, makes two 6 digit codes,
 *   HMACs each with a test pepper (`HMAC-SHA-256(pepper, code)`, sent as `\x<hex>`), calls
 *   `signup_start`, remembers only the two codes by `signupId` (never the password) and answers
 *   `{ signupId, expiresAt }`. The codes are not in the answer: a spec reads them with `codesFor`.
 * - `resend` makes new codes and calls `signup_resend`.
 * - `verify` hashes the submitted codes and calls `signup_verify`; a wrong code is relayed as
 *   `{ verified: false, ... }`. On success it reads `password_hash` of the draft with the service
 *   client, creates the GoTrue user through the admin API with that hash (email and phone
 *   confirmed), calls `signup_finalize` and answers `{ verified: true, status }`.
 *
 * The service-role client lives in Node only; it never reaches the browser.
 */

/** The pepper of the fake only (the real one is an edge secret). Hex string, 32 bytes. */
export const TEST_PEPPER_HEX = '5e1f7a0c9b3d4e6f8a2c4e6081a3c5e79b1d3f5071938b5d7f9a1c3e5b7d9f01';

/** `HMAC-SHA-256(pepper, code)` as a PostgREST `bytea` literal (`\x<hex>`). */
export function hashCode(code: string, pepperHex: string = TEST_PEPPER_HEX): string {
  const digest = createHmac('sha256', Buffer.from(pepperHex, 'hex')).update(code).digest('hex');
  return `\\x${digest}`;
}

/** A 6 digit code (leading zeros kept). */
export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export interface SignupCodes {
  emailCode: string;
  phoneCode: string;
}

interface RpcErrorLike {
  code?: string;
  message?: string;
  details?: string | null;
}

const STATUS_BY_CODE: Readonly<Record<string, 401 | 403 | 404 | 409 | 422>> = {
  PT401: 401,
  PT403: 403,
  PT404: 404,
  PT409: 409,
  PT422: 422,
};

function errorResult(error: RpcErrorLike): FunctionFakeResult {
  const status = STATUS_BY_CODE[error.code ?? ''] ?? 500;
  let field: string | undefined;
  try {
    const parsed = JSON.parse(error.details ?? 'null') as { field?: unknown } | null;
    if (typeof parsed?.field === 'string') field = parsed.field;
  } catch {
    /* details is not JSON */
  }
  return {
    status,
    body: {
      error: {
        status,
        key: error.message ?? 'common.errors.generic',
        ...(field ? { field } : {}),
      },
    },
  };
}

export interface SignupFake {
  /** Handles one request body like the function does. */
  handle(body: unknown): Promise<FunctionFakeResult>;
  /** The codes of the latest send for a signup (what the member would read in the email and SMS). */
  codesFor(signupId: string): SignupCodes;
  /** Every signup id the fake has started, oldest first. */
  signupIds(): string[];
}

/**
 * The function logic without Playwright, so the integration test uses the very same HMAC code and
 * the same calls. `admin` is the service-role client.
 */
export function createSignupFake(admin: SupabaseClient = adminClient()): SignupFake {
  const codes = new Map<string, SignupCodes>();

  async function currentConsentVersions(): Promise<Record<string, string>> {
    // `signup_options` is granted to the anonymous roles, not to `service_role`: read it as the app does.
    const env = stackEnv();
    const anon = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const answer = await anon.rpc('signup_options');
    if (answer.error) throw new Error(`signup_options: ${answer.error.message}`);
    return (answer.data as { consentVersions: Record<string, string> }).consentVersions;
  }

  async function handle(body: unknown): Promise<FunctionFakeResult> {
    const request = signupRequestSchema.safeParse(body);
    if (!request.success) {
      return { status: 422, body: { error: { status: 422, key: 'dbCore.errors.invalidInput' } } };
    }
    const action = request.data;

    if (action.action === 'start') {
      const fresh: SignupCodes = { emailCode: newCode(), phoneCode: newCode() };
      const { language, ...input } = action.input;
      const answer = await admin.rpc('signup_start', {
        p: {
          ...input,
          ...(language ? { language } : {}),
          consentVersions: await currentConsentVersions(),
        },
        // No address: the per-address limit of 6 an hour would count every e2e run from one machine.
        p_ip: null,
        p_email_code_hash: hashCode(fresh.emailCode),
        p_phone_code_hash: hashCode(fresh.phoneCode),
      });
      if (answer.error) return errorResult(answer.error);
      const { signupId, expiresAt } = answer.data as { signupId: string; expiresAt: string };
      codes.set(signupId, fresh);
      return { status: 200, body: { signupId, expiresAt } };
    }

    if (action.action === 'resend') {
      const fresh: SignupCodes = { emailCode: newCode(), phoneCode: newCode() };
      const answer = await admin.rpc('signup_resend', {
        p_signup_id: action.signupId,
        p_email_code_hash: hashCode(fresh.emailCode),
        p_phone_code_hash: hashCode(fresh.phoneCode),
      });
      if (answer.error) return errorResult(answer.error);
      codes.set(action.signupId, fresh);
      return { status: 200, body: { expiresAt: (answer.data as { expiresAt: string }).expiresAt } };
    }

    // verify
    const checked = await admin.rpc('signup_verify', {
      p_signup_id: action.signupId,
      p_email_code_hash: hashCode(action.emailCode),
      p_phone_code_hash: hashCode(action.phoneCode),
    });
    if (checked.error) return errorResult(checked.error);
    const verdict = checked.data as { verified: boolean };
    if (!verdict.verified) return { status: 200, body: verdict };

    // Both codes are right: create the GoTrue user from the bcrypt hash SQL stored (the plaintext
    // password is never held), then finalize in one transaction.
    const draft = await admin
      .from('signup_drafts')
      .select('email, phone, password_hash')
      .eq('id', action.signupId)
      .maybeSingle();
    if (draft.error) throw new Error(`signup_drafts: ${draft.error.message}`);
    let authUserId: string | null = null;
    if (draft.data) {
      const created = await admin.auth.admin.createUser({
        email: draft.data.email as string,
        phone: draft.data.phone as string,
        password_hash: draft.data.password_hash as string,
        email_confirm: true,
        phone_confirm: true,
      });
      // An address or phone that already has an account is answered like a new one (no enumeration).
      authUserId = created.error ? null : created.data.user.id;
    }
    const finalized = await admin.rpc('signup_finalize', {
      p_signup_id: action.signupId,
      p_auth_user_id: authUserId,
    });
    if (finalized.error) return errorResult(finalized.error);
    codes.delete(action.signupId);
    return {
      status: 200,
      body: { verified: true, status: (finalized.data as { status: string }).status },
    };
  }

  return {
    handle,
    codesFor(signupId) {
      const found = codes.get(signupId);
      if (!found) throw new Error(`the signup fake holds no codes for ${signupId}`);
      return found;
    },
    signupIds: () => [...codes.keys()],
  };
}

/** Installs the fake on the browser context and returns it, for `fake.codesFor(signupId)`. */
export async function installSignupFake(
  context: BrowserContext,
  fake: SignupFake = createSignupFake(),
): Promise<SignupFake> {
  await installFunctionFake(context, 'signup', (body) => fake.handle(body));
  return fake;
}

/** A phone number no fixture persona uses: `+359000` and six digits (the SQL format needs E.164). */
let phoneCounter = 0;
export function freshSignupPhone(): string {
  phoneCounter += 1;
  const seed = (Date.now() % 100_000) * 10 + (phoneCounter % 10);
  return `+359000${String(seed).padStart(6, '0').slice(-6)}`;
}
