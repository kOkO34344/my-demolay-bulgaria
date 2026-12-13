import { createContext, useContext, useEffect } from 'react';

import type { CountedCardId } from './workspaceView';

type Report = (id: CountedCardId, count: number | null | undefined) => void;

/** The page collects each card's count here (for the summary and the "all caught up" state). */
export const WorkspaceCountsContext = createContext<Report>(() => undefined);

/**
 * A card reports its count: a number when loaded, `null` when it failed, and `undefined` again
 * while loading or after it unmounts.
 */
export function useReportCount(id: CountedCardId, count: number | null | undefined): void {
  const report = useContext(WorkspaceCountsContext);
  useEffect(() => {
    report(id, count);
  }, [report, id, count]);
  useEffect(() => () => report(id, undefined), [report, id]);
}
