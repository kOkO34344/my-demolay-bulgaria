import { useCallback, useMemo, useState } from 'react';

import { getLegalCatalogue, type LegalCatalogue } from './legalContent';

export interface LegalCatalogueState {
  catalogue: LegalCatalogue | null;
  failed: boolean;
  retry: () => void;
}

/**
 * The catalogue of the legal files, or `failed` when they are missing or malformed (the pages then
 * show a plain error with a retry, never a blank page). `override` lets a test pass fixtures.
 */
export function useLegalCatalogue(override?: LegalCatalogue): LegalCatalogueState {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return useMemo(() => {
    void attempt;
    if (override) return { catalogue: override, failed: false, retry };
    try {
      return { catalogue: getLegalCatalogue(), failed: false, retry };
    } catch (error) {
      console.error('legal content failed to load', error);
      return { catalogue: null, failed: true, retry };
    }
  }, [attempt, override, retry]);
}
