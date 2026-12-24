import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '@/data/errors';
import { db } from '@/data/store';
import { resetClock, setClock } from '@/lib/clock';

import { applyGoldenDues, goldenId } from '../seed/duesGolden';
import { loadState } from '../services/dues';
import { auditEntries, signInAs } from '../testing';
import { createMockDuesRepository } from './duesRepository';

const dues = createMockDuesRepository();
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: unknown) => e,
  );
const ID = (demId: string) => goldenId(demId);

beforeEach(() => {
  setClock(new Date('2027-01-10T09:00:00Z'));
  applyGoldenDues(['ch-1', 'ch-2']);
});
afterEach(() => resetClock());

describe('who may read what (before any ledger is read)', () => {
  it('a signed-out caller is refused', async () => {
    db.setMeta('session', null);
    expect(await rejection(dues.myOverview())).toBeInstanceOf(UnauthorizedError);
  });

  it('a member reads the own ledger and nobody else’s', async () => {
    signInAs('active_member');
    const mine = await dues.myOverview();
    expect(mine.payerIs).toBe('self');
    expect(mine.owesDues).toBe(true);
    expect(mine.charges[0]).toMatchObject({
      periodStart: '2027-01-01',
      amountCents: 800,
      status: 'unpaid',
    });
    expect(await rejection(dues.myOverview(ID('990109')))).toBeInstanceOf(NotFoundError);
    expect(await rejection(dues.personLedger(ID('990109')))).toBeInstanceOf(ForbiddenError);
    expect(await rejection(dues.overview())).toBeInstanceOf(ForbiddenError);
    expect(await rejection(dues.members())).toBeInstanceOf(ForbiddenError);
    expect(await rejection(dues.exportRows('balances'))).toBeInstanceOf(ForbiddenError);
  });

  it('a parent reads the child and pays for the child', async () => {
    signInAs('parent');
    const child = await dues.myOverview('u-member');
    expect(child.payerIs).toBe('parent');
    expect(child.subject.id).toBe('u-member');
    expect(await rejection(dues.myOverview('u-s03'))).toBeInstanceOf(NotFoundError);
  });

  it('a chapter treasurer reads and records for the own chapter only', async () => {
    signInAs('chapter_treasurer');
    const members = await dues.members({ limit: 50 });
    expect(members.items.length).toBeGreaterThan(5);
    expect(members.items.every((m) => m.chapterId === 'ch-1')).toBe(true);
    expect(members.items.some((m) => m.demId === '990120')).toBe(false);
    expect(await rejection(dues.members({ chapterId: 'ch-2' }))).toBeInstanceOf(NotFoundError);
    expect(await rejection(dues.personLedger(ID('990120')))).toBeInstanceOf(NotFoundError);
    const overview = await dues.overview();
    expect(overview.byChapter.map((c) => c.chapterId)).toEqual(['ch-1']);
  });

  it('the sysadmin reads the whole country and the old debts apart', async () => {
    signInAs('sysadmin');
    const overview = await dues.overview();
    expect(overview.byChapter.map((c) => c.chapterId)).toEqual(
      expect.arrayContaining(['ch-1', 'ch-2']),
    );
    expect(overview.legacy.people).toBe(4);
    const senior = await dues.personLedger(ID('990107'));
    expect(senior.balances.legacy?.balanceCents).toBeGreaterThan(0);
    expect(senior.balances.current.chargedCents).toBe(0);
  });
});

describe('recording payments', () => {
  const input = (over: Record<string, unknown> = {}) => ({
    person: ID('990104'),
    ledger: 'current' as const,
    method: 'cash' as const,
    amountCents: 2000,
    receivedOn: '2027-01-09',
    ...over,
  });

  it('records, numbers the receipt without a gap and audits', async () => {
    signInAs('chapter_treasurer');
    const first = await dues.recordPayment(input());
    expect(first.receiptNumber).toBe('DM-R-2027-000006');
    const second = await dues.recordPayment(input({ amountCents: 2100 }));
    expect(second.receiptNumber).toBe('DM-R-2027-000007');
    expect(auditEntries('dues.payment_recorded', first.id)).toHaveLength(1);
    expect(auditEntries('dues.receipt_issued')).toHaveLength(7); // five of the golden seed and these two
    const receipt = await dues.receipt(first.id);
    expect(receipt).toMatchObject({
      number: 'DM-R-2027-000006',
      amountCents: 2000,
      currency: 'EUR',
      purpose: 'dues',
    });
    expect(receipt.payer.demId).toBe('990104');
  });

  it('refuses with the keys of the database, in its order', async () => {
    signInAs('chapter_treasurer');
    const keyOf = async (over: Record<string, unknown>) => {
      const e = (await rejection(dues.recordPayment(input(over)))) as {
        reasonKey?: string;
        formErrorKey?: string;
      } | null;
      return e?.formErrorKey ?? e?.reasonKey ?? null;
    };
    expect(await keyOf({ amountCents: 0 })).toBe('dues.errors.badAmount');
    expect(await keyOf({ method: 'stripe' })).toBe('dues.errors.methodNotAllowed');
    expect(await keyOf({ receivedOn: '2027-01-11' })).toBe('dues.errors.futureDate');
    await dues.recordPayment(input());
    expect(await keyOf({})).toBe('dues.errors.duplicatePayment');
    expect(await rejection(dues.recordPayment(input({ confirmDuplicate: true })))).toBeNull();
  });

  it('a chapter treasurer cannot record for another chapter or for a member of the same chapter without the permission', async () => {
    signInAs('chapter_treasurer');
    expect(await rejection(dues.recordPayment(input({ person: ID('990120') })))).toBeInstanceOf(
      NotFoundError,
    );
    signInAs('chapter_chairman');
    expect(await rejection(dues.recordPayment(input()))).toBeInstanceOf(ForbiddenError);
    signInAs('active_member');
    expect(await rejection(dues.recordPayment(input()))).toBeInstanceOf(NotFoundError);
  });

  it('moves the balance, the oldest charge first, and keeps the old ledger apart', async () => {
    signInAs('chapter_treasurer');
    await dues.recordPayment(input({ person: ID('990105'), amountCents: 500 }));
    const ledger = await dues.personLedger(ID('990105'));
    expect(ledger.balances.current.balanceCents).toBe(300);
    expect(ledger.charges[0]).toMatchObject({
      status: 'partial',
      paidCents: 500,
      outstandingCents: 300,
    });
    expect(ledger.balances.legacy).toBeNull();
    const credit = await dues.personLedger(ID('990109'));
    expect(credit.balances.current.balanceCents).toBe(-2600);
  });
});

describe('voiding and adjusting (national level only)', () => {
  it('a chapter treasurer cannot void or adjust; the sysadmin can', async () => {
    signInAs('chapter_treasurer');
    const payment = await dues.recordPayment({
      person: ID('990104'),
      ledger: 'current',
      method: 'cash',
      amountCents: 1500,
      receivedOn: '2027-01-09',
    });
    expect(await rejection(dues.voidPayment(payment.id, 'entered twice'))).toBeInstanceOf(
      ForbiddenError,
    );
    expect(
      await rejection(
        dues.adjust({
          person: ID('990104'),
          ledger: 'current',
          kind: 'waiver',
          deltaCents: -100,
          reasonCode: 'hardship',
        }),
      ),
    ).toBeInstanceOf(ForbiddenError);
    signInAs('sysadmin');
    expect(await rejection(dues.voidPayment(payment.id, ''))).toBeInstanceOf(ValidationError);
    const voided = await dues.voidPayment(payment.id, 'entered twice');
    expect(voided).toMatchObject({
      state: 'void',
      receiptState: 'cancelled',
      receiptNumber: 'DM-R-2027-000006',
    });
    expect(await rejection(dues.voidPayment(payment.id, 'again please'))).toBeInstanceOf(
      ConflictError,
    );
    expect(auditEntries('dues.payment_voided', payment.id)).toHaveLength(1);
    // the number is kept: the next receipt does not reuse it
    const next = await dues.recordPayment({
      person: ID('990104'),
      ledger: 'current',
      method: 'cash',
      amountCents: 1600,
      receivedOn: '2027-01-09',
    });
    expect(next.receiptNumber).toBe('DM-R-2027-000007');
  });

  it('adjustments have a sign per kind and lower or raise what is owed', async () => {
    signInAs('sysadmin');
    const base = { person: ID('990105'), ledger: 'current' as const, reasonCode: 'hardship' };
    expect(
      await rejection(dues.adjust({ ...base, kind: 'waiver', deltaCents: 100 })),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(dues.adjust({ ...base, kind: 'refund', deltaCents: -100 })),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(dues.adjust({ ...base, kind: 'correction', deltaCents: 0 })),
    ).toBeInstanceOf(ValidationError);
    const waived = await dues.adjust({ ...base, kind: 'waiver', deltaCents: -800 });
    expect(waived.deltaCents).toBe(-800);
    const ledger = await dues.personLedger(ID('990105'));
    expect(ledger.balances.current.balanceCents).toBe(0);
    expect(ledger.charges[0]?.status).toBe('paid');
  });
});

describe('rates and settings (the sysadmin only)', () => {
  it('refuses everybody else, then keeps one row per month', async () => {
    signInAs('chapter_treasurer');
    const rate = {
      effectiveFrom: '2027-04-01',
      monthlyCents: 1000,
      quarterlyCents: 3000,
      yearlyCents: 12000,
    };
    expect(await rejection(dues.setRates(rate))).toBeInstanceOf(ForbiddenError);
    expect(await rejection(dues.setSettings({ generateAheadDays: 20 }))).toBeInstanceOf(
      ForbiddenError,
    );
    signInAs('sysadmin');
    expect(await dues.setRates(rate)).toEqual(rate);
    expect(await rejection(dues.setRates(rate))).toBeInstanceOf(ConflictError);
    expect(await rejection(dues.setRates({ ...rate, effectiveFrom: '2027-05-15' }))).toBeInstanceOf(
      ValidationError,
    );
    expect((await dues.overview()).rates.map((r) => r.effectiveFrom)).toEqual([
      '2027-01-01',
      '2027-04-01',
    ]);
  });

  it('settings change by key; the start month locks once charges exist', async () => {
    signInAs('sysadmin');
    const next = await dues.setSettings({ generateAheadDays: 20, remindersFrom: '2027-03-01' });
    expect(next).toMatchObject({
      generateAheadDays: 20,
      remindersFrom: '2027-03-01',
      startMonth: '2027-01-01',
    });
    expect(await rejection(dues.setSettings({ startMonth: '2027-02-01' }))).toBeInstanceOf(
      ConflictError,
    );
    expect(await rejection(dues.setSettings({}))).toBeInstanceOf(ValidationError);
    expect(auditEntries('dues.settings_set')).toHaveLength(1);
  });
});

describe('the daily run', () => {
  it('runs once a day and never charges twice', async () => {
    signInAs('active_member');
    await dues.myOverview();
    const before = loadState().charges.length;
    await dues.myOverview();
    expect(loadState().charges.length).toBe(before);
    setClock(new Date('2027-02-20T09:00:00Z'));
    const mine = await dues.myOverview();
    expect(mine.charges.map((c) => c.periodStart)).toEqual(
      expect.arrayContaining(['2027-01-01', '2027-02-01', '2027-03-01']),
    );
    expect(new Set(mine.charges.map((c) => c.periodStart)).size).toBe(mine.charges.length);
  });

  it('sends reminders only from the reminder date, once per stage', async () => {
    signInAs('sysadmin');
    await dues.setSettings({ remindersFrom: '2027-02-01' });
    const count = () =>
      db
        .list('notifications')
        .filter(
          (n) => n.title.kind === 'key' && n.title.key === 'dues.notifications.reminder.title',
        ).length;
    setClock(new Date('2027-01-20T09:00:00Z'));
    signInAs('active_member');
    await dues.myOverview();
    expect(count()).toBe(0);
    setClock(new Date('2027-02-10T09:00:00Z'));
    await dues.myOverview();
    const sent = count();
    expect(sent).toBeGreaterThan(0);
    const state = loadState();
    expect(state.reminders.length).toBeGreaterThan(0);
    expect(count()).toBe(sent);
  });
});

describe('the card checkout', () => {
  it('computes the amount on the server and refuses a payment the provider does not offer', async () => {
    signInAs('active_member');
    const prepared = await dues.checkoutPrepare(undefined, 'current', 0);
    expect(prepared).toMatchObject({ amountCents: 800, currency: 'EUR', aheadMonths: 0 });
    expect(prepared.reference).toBe('DM-' + (await dues.myOverview()).subject.demId + '-2027-01');
    const ahead = await dues.checkoutPrepare(undefined, 'current', 3);
    expect(ahead.amountCents).toBe(800 + 3 * 800);
    expect(await rejection(dues.checkoutPrepare(undefined, 'current', 13))).toBeInstanceOf(
      ValidationError,
    );
    expect(await rejection(dues.checkoutPrepare(undefined, 'legacy', 0))).toBeInstanceOf(
      ValidationError,
    );
    expect(await rejection(dues.startCheckout(prepared.sessionId))).toBeInstanceOf(ConflictError);
  });

  it('says there is nothing to pay when nothing is owed', async () => {
    signInAs('chapter_treasurer');
    expect(await rejection(dues.checkoutPrepare(undefined, 'current', 0))).toBeInstanceOf(
      ConflictError,
    );
  });
});

describe('exports', () => {
  it('write one audit entry and stay in scope', async () => {
    signInAs('chapter_treasurer');
    const balances = await dues.exportRows('balances');
    expect(balances.rows.length).toBeGreaterThan(5);
    expect(balances.rows.every((r) => r.chapter === 'Sveta Sofia Chapter')).toBe(true);
    expect(auditEntries('dues.exported')).toHaveLength(1);
    const payments = await dues.exportRows('payments');
    expect(payments.rows.every((r) => r.demId !== '990120')).toBe(true);
    expect(auditEntries('dues.exported')).toHaveLength(2);
    expect(await rejection(dues.exportRows('everything' as never))).toBeInstanceOf(ValidationError);
  });
});

describe('members table', () => {
  it('filters by state and by DeM ID or name, and pages', async () => {
    signInAs('sysadmin');
    expect((await dues.members({ q: '990101' })).items.map((m) => m.demId)).toEqual(['990101']);
    expect((await dues.members({ q: 'rangelov' })).items.map((m) => m.demId)).toEqual(['990103']);
    expect((await dues.members({ state: 'credit' })).items.map((m) => m.demId)).toEqual(['990109']);
    expect((await dues.members({ state: 'no_dem_id' })).total).toBe(1);
    const page = await dues.members({ limit: 3, offset: 0 });
    expect(page.items).toHaveLength(3);
    expect(page.total).toBeGreaterThan(3);
    expect((await dues.members({ limit: 500 })).items.length).toBeLessThanOrEqual(50);
    expect(await rejection(dues.members({ state: 'nonsense' as never }))).toBeInstanceOf(
      ValidationError,
    );
  });
});

describe('plans', () => {
  it('apply from the first month not yet charged and are refused for a person who owes nothing', async () => {
    signInAs('active_member');
    const plan = await dues.setPlan(undefined, 'quarterly');
    expect(plan.cadence).toBe('quarterly');
    expect(plan.effectiveFrom >= '2027-01-01').toBe(true);
    expect(await rejection(dues.setPlan(undefined, 'weekly' as never))).toBeInstanceOf(
      ValidationError,
    );
    expect(auditEntries('dues.plan_set')).toHaveLength(1);
    signInAs('chapter_treasurer');
    expect(await rejection(dues.setPlan(undefined, 'monthly'))).toBeInstanceOf(ConflictError);
  });
});
