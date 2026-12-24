import type { ID } from '@/domain';
import { parseBankReference } from '@/domain/rules/dues';
import { MEMBER_DUES_STATES, type MemberDuesState } from '@/domain/types/dues';

export const TREASURY_TABS = ['overview', 'members', 'payments', 'old', 'settings'] as const;
export type TreasuryTab = (typeof TREASURY_TABS)[number];

export interface TreasuryUrlState {
  tab: TreasuryTab;
  chapter: ID | null;
  state: MemberDuesState | null;
  q: string;
  from: string | null;
  to: string | null;
  person: ID | null;
  page: number;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Reads `/treasury?tab=&chapter=&state=&q=&from=&to=&person=&page=`, dropping anything malformed. */
export function parseTreasuryQuery(params: URLSearchParams): TreasuryUrlState {
  const tab = params.get('tab');
  const state = params.get('state');
  const from = params.get('from');
  const to = params.get('to');
  const page = Number(params.get('page') ?? '1');
  return {
    tab: (TREASURY_TABS as readonly string[]).includes(tab ?? '')
      ? (tab as TreasuryTab)
      : 'overview',
    chapter: params.get('chapter') || null,
    state: (MEMBER_DUES_STATES as readonly string[]).includes(state ?? '')
      ? (state as MemberDuesState)
      : null,
    q: params.get('q') ?? '',
    from: from && DATE.test(from) ? from : null,
    to: to && DATE.test(to) ? to : null,
    person: params.get('person') || null,
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

export function serializeTreasuryQuery(state: TreasuryUrlState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.tab !== 'overview') params.set('tab', state.tab);
  if (state.chapter) params.set('chapter', state.chapter);
  if (state.state) params.set('state', state.state);
  if (state.q) params.set('q', state.q);
  if (state.from) params.set('from', state.from);
  if (state.to) params.set('to', state.to);
  if (state.person) params.set('person', state.person);
  if (state.page > 1) params.set('page', String(state.page));
  return params;
}

export interface ReferenceMatch {
  demId: string;
  /** True for `DM-<DeM ID>-OLD`: the payment goes to the old debts. */
  old: boolean;
}

/**
 * The DeM ID and ledger a pasted bank reference points at. `parseBankReference` reads the references the app makes for
 * numeric DeM IDs; a reference whose DeM ID has other characters (`DM-DEM-BG-10421-2027-01`) is read by its shape, so the
 * Treasurer can still find the person. Null when the text is not a reference.
 */
export function referenceToPerson(text: string): ReferenceMatch | null {
  const parsed = parseBankReference(text);
  if (parsed) return { demId: parsed.demId, old: parsed.old };
  const cleaned = text.replace(/[\s\u00a0]+/g, '').toUpperCase();
  const match = /^DM-([0-9A-Z-]{3,20}?)-(?:(\d{4})-(0[1-9]|1[0-2])|(OLD))$/.exec(cleaned);
  if (!match) return null;
  return { demId: match[1] as string, old: !!match[4] };
}
