import { NotImplementedError } from '@/data/errors';
import type { DuesRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * The Supabase dues repository. M2f.7 fills it on the database functions of band 95 (the interface names each one); until
 * then every method says so, exactly as the interface lists them, so the shell test pins the method set.
 */
export function createSupabaseDuesRepository(deps: SupabaseDeps): DuesRepository {
  void deps;
  const missing = (method: string) => () =>
    Promise.reject(new NotImplementedError(`dues.${method}`));
  return {
    myOverview: missing('myOverview'),
    setPlan: missing('setPlan'),
    overview: missing('overview'),
    members: missing('members'),
    personLedger: missing('personLedger'),
    recordPayment: missing('recordPayment'),
    voidPayment: missing('voidPayment'),
    adjust: missing('adjust'),
    setRates: missing('setRates'),
    setSettings: missing('setSettings'),
    exportRows: missing('exportRows'),
    checkoutPrepare: missing('checkoutPrepare'),
    receipt: missing('receipt'),
    startCheckout: missing('startCheckout'),
  };
}
