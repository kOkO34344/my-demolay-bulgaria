import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { DuesRepository } from '@/data/repositories';
import type { ID, ISODate } from '@/domain';

/**
 * The contract of `DuesRepository` (M2f.7), run against the mock (`npm test`) and against the Supabase adapter on a local
 * full stack (`npm run test:integration`). Both sides seed the same fictional dues cases with the same DeM IDs (990101 to
 * 990140; the mock from its golden fixture, the database from `99_dues.sql`), so the suite finds people by DeM ID and never
 * by id. It reads no clock of its own and asserts changes relative to what it read first: the mock runs at a fixed date,
 * the stack on the wall clock.
 */

export type DuesContractRole = 'member' | 'parent' | 'treasurer' | 'admin';

export interface DuesContractSetup {
  /** The repository signed in as the role: the active member, the parent of the member, the Treasurer of chapter 1, a sysadmin. */
  as(role: DuesContractRole): Promise<DuesRepository>;
  /** The ledger the parent pays for (the member's own subject). */
  child(): ID;
  /** A chapter outside the chapter Treasurer's scope (the chapter of 990120). */
  otherChapter(): ID;
  /** Today's date on that side, for a payment received today. */
  today(): ISODate;
}

const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: unknown) => e,
  );

const NOBODY = '00000000-0000-4000-8000-0000000000ff';

async function personId(repo: DuesRepository, demId: string): Promise<ID> {
  const page = await repo.members({ q: demId });
  const row = page.items.find((item) => item.demId === demId);
  if (!row) throw new Error(`no dues row for DeM ID ${demId}`);
  return row.id;
}

export function describeDuesContract(name: string, setup: DuesContractSetup): void {
  describe(`DuesRepository contract (${name})`, () => {
    it('a member reads the own ledger and nothing of the treasury', async () => {
      const dues = await setup.as('member');
      const mine = await dues.myOverview();
      expect(mine.payerIs).toBe('self');
      expect(Number.isSafeInteger(mine.balances.current.balanceCents)).toBe(true);
      expect(await rejection(dues.myOverview(NOBODY))).toBeInstanceOf(NotFoundError);
      expect(await rejection(dues.overview())).toBeInstanceOf(ForbiddenError);
      expect(await rejection(dues.members())).toBeInstanceOf(ForbiddenError);
      expect(await rejection(dues.listPayments())).toBeInstanceOf(ForbiddenError);
      expect(await rejection(dues.exportRows('balances'))).toBeInstanceOf(ForbiddenError);
      expect(await rejection(dues.setSettings({ confirmQ21Receipt: false }))).toBeInstanceOf(
        ForbiddenError,
      );
    });

    it('a parent reads the linked child as the payer', async () => {
      const dues = await setup.as('parent');
      const child = await dues.myOverview(setup.child());
      expect(child.payerIs).toBe('parent');
      expect(child.subject.id).toBe(setup.child());
    });

    it('a chapter Treasurer reads the own chapter only, on the member table and the journal', async () => {
      const dues = await setup.as('treasurer');
      const other = setup.otherChapter();
      expect((await dues.members({ q: '990120' })).total).toBe(0);
      expect((await dues.members({ q: '990109' })).total).toBe(1);
      expect(await rejection(dues.members({ chapterId: other }))).toBeInstanceOf(NotFoundError);
      const journal = await dues.listPayments();
      expect(journal.items.length).toBeGreaterThan(0);
      expect(journal.items.some((row) => row.demId === '990120')).toBe(false);
      expect(new Set(journal.items.map((row) => row.chapterId)).size).toBe(1);
      expect(await rejection(dues.listPayments({ chapterId: other }))).toBeInstanceOf(
        NotFoundError,
      );
      const page = await dues.members({ limit: 10_000 });
      expect(page.items.length).toBeLessThanOrEqual(50);
    });

    it('filters the old debts on the server', async () => {
      const dues = await setup.as('treasurer');
      const old = await dues.members({ state: 'legacy' });
      expect(old.items.map((row) => row.demId)).toEqual(
        expect.arrayContaining(['990101', '990107', '990110', '990111']),
      );
      expect(old.items.every((row) => row.legacyBalanceCents !== null)).toBe(true);
      expect(old.total).toBe(old.items.length);
    });

    it('filters the journal and refuses a range that ends before it starts', async () => {
      const dues = await setup.as('treasurer');
      const old = await dues.listPayments({ ledger: 'legacy' });
      expect(old.items.every((row) => row.ledger === 'legacy')).toBe(true);
      expect(old.validCents.current).toBe(0);
      const cash = await dues.listPayments({ method: 'cash' });
      expect(cash.items.every((row) => row.method === 'cash')).toBe(true);
      expect(
        await rejection(dues.listPayments({ from: '2027-02-01', to: '2027-01-01' })),
      ).toBeInstanceOf(ValidationError);
    });

    it('records a transfer in scope: the balance drops, a receipt is issued, the journal shows it', async () => {
      const dues = await setup.as('treasurer');
      const person = await personId(dues, '990109');
      const before = await dues.personLedger(person);
      expect(before.canRecord).toBe(true);
      expect(before.canAdjust).toBe(false);
      const reference = `DM-990109-C${Date.now() % 1_000_000}`;
      const input = {
        person,
        ledger: 'current' as const,
        method: 'bank_transfer' as const,
        amountCents: 1234,
        receivedOn: setup.today(),
        reference,
      };
      const payment = await dues.recordPayment(input);
      expect(payment).toMatchObject({ state: 'valid', amountCents: 1234, receiptState: 'valid' });
      expect(payment.receiptNumber).toMatch(/^DM-R-\d{4}-\d{6}$/);
      const after = await dues.personLedger(person);
      expect(after.balances.current.balanceCents).toBe(before.balances.current.balanceCents - 1234);
      expect(await rejection(dues.recordPayment(input))).toBeInstanceOf(ConflictError);

      const journal = await dues.listPayments({ from: setup.today(), to: setup.today() });
      expect(journal.items.find((row) => row.id === payment.id)).toMatchObject({
        personId: person,
        demId: '990109',
        receiptNumber: payment.receiptNumber,
      });
      expect((await dues.receipt(payment.id)).number).toBe(payment.receiptNumber);

      expect(await rejection(dues.voidPayment(payment.id, 'entered twice'))).toBeInstanceOf(
        ForbiddenError,
      );
      expect(
        await rejection(
          dues.adjust({
            person,
            ledger: 'current',
            kind: 'waiver',
            deltaCents: -100,
            reasonCode: 'hardship',
          }),
        ),
      ).toBeInstanceOf(ForbiddenError);

      const member = await setup.as('member');
      expect(await rejection(member.receipt(payment.id))).toBeInstanceOf(NotFoundError);

      const admin = await setup.as('admin');
      const voided = await admin.voidPayment(payment.id, 'entered twice by mistake');
      expect(voided).toMatchObject({ state: 'void', receiptState: 'cancelled' });
      expect(voided.receiptNumber).toBe(payment.receiptNumber);
      const voids = await admin.listPayments({ state: 'void' });
      expect(voids.items.some((row) => row.id === payment.id)).toBe(true);
    });

    it('refuses a record outside the scope as not found', async () => {
      const admin = await setup.as('admin');
      const outside = await personId(admin, '990120');
      const dues = await setup.as('treasurer');
      expect(
        await rejection(
          dues.recordPayment({
            person: outside,
            ledger: 'current',
            method: 'cash',
            amountCents: 100,
            receivedOn: setup.today(),
          }),
        ),
      ).toBeInstanceOf(NotFoundError);
      expect(await rejection(dues.personLedger(outside))).toBeInstanceOf(NotFoundError);
    });

    it('exports in scope, and the sysadmin saves a setting', async () => {
      const dues = await setup.as('treasurer');
      const rows = await dues.exportRows('payments');
      expect(rows.kind).toBe('payments');
      expect(rows.rows.some((row) => row.demId === '990120')).toBe(false);
      expect(await rejection(dues.setSettings({ confirmQ21Receipt: true }))).toBeInstanceOf(
        ForbiddenError,
      );

      const admin = await setup.as('admin');
      const { settings } = await admin.overview();
      const saved = await admin.setSettings({ confirmQ21Receipt: settings.confirmQ21Receipt });
      expect(saved).toEqual(settings);
    });
  });
}
