import { createContext, useContext } from 'react';

export interface TourContextValue {
  /** "Show the tour again": forgets what was seen and opens the tour at once. */
  replay: () => void;
}

export const TourContext = createContext<TourContextValue | null>(null);

/** The replay function, or null outside the signed-in shell. */
export function useTourReplay(): (() => void) | null {
  return useContext(TourContext)?.replay ?? null;
}
