import { useMutation, useQueryClient } from '@tanstack/react-query';

import { env } from '@/lib/env';

/**
 * "Reset demo data" (prototype only): restores the seeded state, keeps the session, then refetches
 * everything. No-op outside mock mode.
 */
export function useResetDemoData() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      // The literal check lets the bundler drop the store (and its seed) from non-mock builds.
      if (
        import.meta.env.VITE_DATA_SOURCE !== 'api' &&
        import.meta.env.VITE_DATA_SOURCE !== 'supabase' &&
        env.dataSource === 'mock'
      ) {
        const { resetDemoData } = await import('@/data/store/db');
        resetDemoData({ keepSession: true });
      }
    },
    onSuccess: () => client.resetQueries(),
  });
}
