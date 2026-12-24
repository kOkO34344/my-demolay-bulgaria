import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { applyGoldenDues, goldenId } from '@/data/mock/seed/duesGolden';
import { signInAs } from '@/data/mock/testing';
import { resetClock, setClock } from '@/lib/clock';
import { createTestQueryClient } from '@/test/render';

import {
  useDuesMembers,
  useDuesOverview,
  useDuesSettings,
  useExportDues,
  useMyDues,
  usePersonLedger,
  useReceipt,
  useRecordPayment,
  useSetSettings,
  useVoidPayment,
} from './dues';
import { queryKeys } from './queryKeys';

function setup() {
  const client = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

beforeEach(() => {
  setClock(new Date('2027-01-10T09:00:00Z'));
  applyGoldenDues(['ch-1', 'ch-2']);
});
afterEach(() => resetClock());

describe('dues query keys', () => {
  it('nest under the dues domain, one per question', () => {
    expect(queryKeys.dues.my('p1')).toEqual(['mdb', 'dues', 'my', 'p1']);
    expect(queryKeys.dues.my()[3]).toBe('self');
    expect(queryKeys.dues.members({ q: 'a' }).slice(0, 3)).toEqual(['mdb', 'dues', 'members']);
    expect(queryKeys.dues.ledger('p1')[1]).toBe('dues');
  });
});

describe('dues hooks', () => {
  it('a member reads the own ledger', async () => {
    signInAs('active_member');
    const { wrapper } = setup();
    const mine = renderHook(() => useMyDues(), { wrapper });
    await waitFor(() => expect(mine.result.current.data?.payerIs).toBe('self'));
  });

  it('a treasurer reads the table, the ledger, the settings and records a payment, which refreshes them', async () => {
    signInAs('chapter_treasurer');
    const { wrapper } = setup();
    const members = renderHook(() => useDuesMembers({ q: '990104' }), { wrapper });
    const overview = renderHook(() => useDuesOverview(), { wrapper });
    const ledger = renderHook(() => usePersonLedger(goldenId('990104')), { wrapper });
    const settings = renderHook(() => useDuesSettings(), { wrapper });
    await waitFor(() => expect(members.result.current.data?.items).toHaveLength(1));
    await waitFor(() =>
      expect(ledger.result.current.data?.balances.current.balanceCents).toBe(9600),
    );
    await waitFor(() => expect(settings.result.current.settings?.startMonth).toBe('2027-01-01'));
    const collected = () => overview.result.current.data?.collectedCents;
    await waitFor(() => expect(collected()).toBeDefined());
    const before = collected() ?? 0;

    const record = renderHook(() => useRecordPayment(), { wrapper });
    let paymentId = '';
    await act(async () => {
      const payment = await record.result.current.mutateAsync({
        person: goldenId('990104'),
        ledger: 'current',
        method: 'cash',
        amountCents: 3000,
        receivedOn: '2027-01-09',
      });
      paymentId = payment.id;
    });
    await waitFor(() =>
      expect(ledger.result.current.data?.balances.current.balanceCents).toBe(6600),
    );
    await waitFor(() => expect(collected()).toBe(before + 3000));
    const receipt = renderHook(() => useReceipt(paymentId), { wrapper });
    await waitFor(() => expect(receipt.result.current.data?.number).toBe('DM-R-2027-000006'));
    const exported = renderHook(() => useExportDues(), { wrapper });
    let exportedRows = -1;
    await act(async () => {
      exportedRows = (await exported.result.current.mutateAsync({ kind: 'payments' })).rows.length;
    });
    expect(exportedRows).toBeGreaterThan(0);
  });

  it('the sysadmin voids and changes the settings through hooks', async () => {
    signInAs('sysadmin');
    const { wrapper } = setup();
    const record = renderHook(() => useRecordPayment(), { wrapper });
    const voidIt = renderHook(() => useVoidPayment(), { wrapper });
    const set = renderHook(() => useSetSettings(), { wrapper });
    let id = '';
    await act(async () => {
      id = (
        await record.result.current.mutateAsync({
          person: goldenId('990104'),
          ledger: 'current',
          method: 'cash',
          amountCents: 1000,
          receivedOn: '2027-01-09',
        })
      ).id;
    });
    await act(async () => {
      await voidIt.result.current.mutateAsync({ paymentId: id, reason: 'entered twice' });
    });
    expect(voidIt.result.current.data?.state).toBe('void');
    await act(async () => {
      await set.result.current.mutateAsync({ generateAheadDays: 21 });
    });
    expect(set.result.current.data?.generateAheadDays).toBe(21);
  });
});
