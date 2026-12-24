import { z } from 'zod';

import { vmsg } from '@/i18n/validation';

import { idSchema, isoDateSchema, optionalText } from './common';
import { ADJUSTMENT_KINDS, CADENCES, MEMBER_DUES_STATES, RECORDABLE_METHODS } from '../types/dues';

/**
 * Command schemas of dues (M2f.2). Messages are i18n keys. An amount is typed in euro and parsed into cents without any
 * float: `"8,50"` and `"8.50"` both mean 850; more than two decimals are refused. Imported by path
 * (`@/domain/schemas/dues`), not through the barrel.
 */

export const NOTE_MAX = 200;
/** The largest amount one payment may carry: a safety net against a slipped zero. */
export const AMOUNT_MAX_CENTS = 1_000_000;

/**
 * Euro text to cents, or null when it is not an amount: digits with an optional "," or "." and at most two decimals,
 * spaces tolerated. Never goes through a float.
 */
export function parseEuroToCents(text: string): number | null {
  const clean = text.replace(/[\s\u00a0]/g, '').replace(/€$/, '');
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  const euros = Number(match[1]);
  const cents = Number((match[2] ?? '').padEnd(2, '0') || '0');
  return euros * 100 + cents;
}

/** Cents to the plain input text ("8,50"): the inverse of `parseEuroToCents` for the form. */
export function centsToEuroText(cents: number): string {
  const whole = Math.trunc(Math.abs(cents) / 100);
  const part = String(Math.abs(cents) % 100).padStart(2, '0');
  return `${cents < 0 ? '-' : ''}${whole},${part}`;
}

/** The amount field of a form (text) as positive cents. */
export const euroAmountSchema = z
  .string({ error: 'validation.required' })
  .transform((value, ctx) => {
    const cents = parseEuroToCents(value);
    if (cents === null) {
      ctx.addIssue({ code: 'custom', message: 'dues.errors.badAmount' });
      return z.NEVER;
    }
    return cents;
  })
  .refine((cents) => cents > 0, { error: 'dues.errors.badAmount' })
  .refine((cents) => cents <= AMOUNT_MAX_CENTS, { error: 'dues.errors.badAmount' });

const centsSchema = z
  .number({ error: 'validation.invalidNumber' })
  .int({ error: 'dues.errors.badAmount' })
  .safe({ error: 'dues.errors.badAmount' });

const noteSchema = optionalText(NOTE_MAX)
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .optional();

const ledgerSchema = z.enum(['current', 'legacy'], { error: 'validation.selectOption' });

export const planSchema = z.object({
  person: idSchema.optional(),
  cadence: z.enum(CADENCES as [string, ...string[]], { error: 'validation.selectOption' }),
});

export const recordPaymentSchema = z.object({
  person: idSchema,
  ledger: ledgerSchema,
  method: z.enum(RECORDABLE_METHODS as unknown as [string, ...string[]], {
    error: 'dues.errors.methodNotAllowed',
  }),
  amountCents: centsSchema.refine((c) => c > 0 && c <= AMOUNT_MAX_CENTS, {
    error: 'dues.errors.badAmount',
  }),
  receivedOn: isoDateSchema,
  reference: optionalText(80).nullable().optional(),
  note: noteSchema,
  confirmDuplicate: z.boolean().optional(),
});

export const adjustSchema = z
  .object({
    person: idSchema,
    ledger: ledgerSchema,
    kind: z.enum(ADJUSTMENT_KINDS as unknown as [string, ...string[]], {
      error: 'validation.selectOption',
    }),
    deltaCents: centsSchema.refine((c) => c !== 0, { error: 'dues.errors.badAmount' }),
    reasonCode: z.string().regex(/^[a-z_]{2,40}$/, { error: 'validation.invalidFormat' }),
    note: noteSchema,
  })
  .refine(
    (v) =>
      !((v.kind === 'waiver' || v.kind === 'write_off') && v.deltaCents > 0) &&
      !(v.kind === 'refund' && v.deltaCents < 0),
    { error: 'dues.errors.badAmount', path: ['deltaCents'] },
  );

const firstOfMonth = isoDateSchema.refine((d) => d.endsWith('-01'), {
  error: 'validation.invalidDate',
});

export const ratesSchema = z.object({
  effectiveFrom: firstOfMonth,
  monthlyCents: centsSchema.refine((c) => c >= 0, { error: 'dues.errors.badAmount' }),
  quarterlyCents: centsSchema.refine((c) => c >= 0, { error: 'dues.errors.badAmount' }),
  yearlyCents: centsSchema.refine((c) => c >= 0, { error: 'dues.errors.badAmount' }),
});

export const settingsSchema = z
  .object({
    startMonth: firstOfMonth,
    generateAheadDays: z
      .number()
      .int()
      .min(0, { error: 'validation.invalid' })
      .max(60, { error: 'validation.invalid' }),
    reminderOffsets: z
      .array(z.number().int().min(-999).max(999), { error: 'validation.invalid' })
      .min(1, { error: 'validation.invalid' })
      .max(8, { error: 'validation.invalid' }),
    remindersFrom: isoDateSchema.nullable(),
    confirmQ18Retention: z.boolean(),
    confirmQ21Receipt: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { error: 'validation.required' });

export const duesMembersQuerySchema = z.object({
  chapterId: idSchema.optional(),
  state: z.enum(MEMBER_DUES_STATES as unknown as [string, ...string[]]).optional(),
  q: optionalText(80).optional(),
  /** Clamped to `DUES_PAGE_MAX` by the repository, as the database does. */
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});

/** The filters of the payments journal, as `dues_payments_list` validates them. */
export const paymentsJournalQuerySchema = z
  .object({
    chapterId: idSchema.optional(),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    method: z.enum(['bank_transfer', 'cash', 'stripe']).optional(),
    state: z.enum(['valid', 'void']).optional(),
    ledger: z.enum(['current', 'legacy']).optional(),
    /** Clamped to `DUES_PAGE_MAX` by the repository, as the database does. */
    limit: z.number().int().min(1).optional(),
    offset: z.number().int().min(0).optional(),
  })
  .refine((q) => !q.from || !q.to || q.to >= q.from, { path: ['to'], message: 'beforeFrom' });

export const duesExportKindSchema = z.enum(['balances', 'payments']);

export const voidReasonSchema = z
  .string({ error: 'dues.errors.reasonRequired' })
  .trim()
  .min(5, { error: 'dues.errors.reasonRequired' })
  .max(NOTE_MAX, { error: vmsg('validation.tooLong', { count: NOTE_MAX }) });

export const checkoutSchema = z.object({
  person: idSchema.optional(),
  ledger: ledgerSchema,
  aheadMonths: z.number().int().min(0).max(12, { error: 'dues.errors.aheadInvalid' }),
});
