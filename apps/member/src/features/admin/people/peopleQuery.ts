import type { ClaimState, PersonMemberType, PersonQuery, WaveNumber } from '@/domain/types/people';
import { CLAIM_STATES, PERSON_MEMBER_TYPES, WAVE_NUMBERS } from '@/domain/types/people';

/**
 * The URL state of the People screen: `?q=&chapter=&type=&claim=&wave=&view=&page=&person=`. Pure
 * functions, no React. The page size is passed explicitly (25). Nothing here holds a personal value
 * other than the text the user typed into the search box.
 */

export const PEOPLE_PAGE_SIZE = 25;

export type PeopleWaveFilter = WaveNumber | 'none' | 'all';
export type PeopleView = 'all' | 'noEmail';

export interface PeopleUrlState {
  q: string;
  chapter: string;
  type: PersonMemberType | 'all';
  claim: ClaimState | 'all';
  wave: PeopleWaveFilter;
  view: PeopleView;
  page: number;
  person: string | null;
}

export const DEFAULT_PEOPLE_URL_STATE: PeopleUrlState = {
  q: '',
  chapter: 'all',
  type: 'all',
  claim: 'all',
  wave: 'all',
  view: 'all',
  page: 1,
  person: null,
};

export function parsePeopleQuery(params: URLSearchParams): PeopleUrlState {
  const type = params.get('type');
  const claim = params.get('claim');
  const wave = params.get('wave');
  const page = Number.parseInt(params.get('page') ?? '', 10);
  return {
    q: (params.get('q') ?? '').slice(0, 80),
    chapter: params.get('chapter') || 'all',
    type: (PERSON_MEMBER_TYPES as readonly string[]).includes(type ?? '')
      ? (type as PersonMemberType)
      : 'all',
    claim: (CLAIM_STATES as readonly string[]).includes(claim ?? '')
      ? (claim as ClaimState)
      : 'all',
    wave:
      wave === 'none'
        ? 'none'
        : (WAVE_NUMBERS as readonly number[]).includes(Number(wave))
          ? (Number(wave) as WaveNumber)
          : 'all',
    view: params.get('view') === 'noEmail' ? 'noEmail' : 'all',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    person: params.get('person') || null,
  };
}

/** Writes only the values that differ from the defaults, so the default URL stays clean. */
export function serializePeopleQuery(state: PeopleUrlState): URLSearchParams {
  const params = new URLSearchParams();
  const d = DEFAULT_PEOPLE_URL_STATE;
  if (state.q.trim()) params.set('q', state.q.trim());
  if (state.chapter !== d.chapter) params.set('chapter', state.chapter);
  if (state.type !== d.type) params.set('type', state.type);
  if (state.claim !== d.claim) params.set('claim', state.claim);
  if (state.wave !== d.wave) params.set('wave', String(state.wave));
  if (state.view !== d.view) params.set('view', state.view);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.person) params.set('person', state.person);
  return params;
}

export function hasActivePeopleFilters(state: PeopleUrlState): boolean {
  const d = DEFAULT_PEOPLE_URL_STATE;
  return (
    state.q.trim() !== '' ||
    state.chapter !== d.chapter ||
    state.type !== d.type ||
    state.claim !== d.claim ||
    state.wave !== d.wave ||
    state.view !== d.view
  );
}

export function toPersonQuery(state: PeopleUrlState): PersonQuery {
  return {
    page: state.page,
    pageSize: PEOPLE_PAGE_SIZE,
    ...(state.q.trim() ? { search: state.q.trim() } : {}),
    ...(state.chapter !== 'all' ? { chapterId: state.chapter } : {}),
    ...(state.type !== 'all' ? { memberType: state.type } : {}),
    ...(state.claim !== 'all' ? { claimState: state.claim } : {}),
    ...(state.wave !== 'all' ? { wave: state.wave } : {}),
    ...(state.view === 'noEmail' ? { noEmail: true } : {}),
  };
}
