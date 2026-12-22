import type { WaveRepository } from '@/data/repositories';

import { notYet } from '../notYet';
import type { SupabaseDeps } from '../rpc';

/** Stub (M2d.2): M2d.9 maps the methods to `waves_list`, `wave_preview`, `wave_close` and the `claim-send` function. */
export function createSupabaseWaveRepository(_deps: SupabaseDeps): WaveRepository {
  return {
    list: () => notYet('waves.list'),
    preview: () => notYet('waves.preview'),
    open: () => notYet('waves.open'),
    remind: () => notYet('waves.remind'),
    close: () => notYet('waves.close'),
    sendOne: () => notYet('waves.sendOne'),
  };
}
