import type { ID } from '@/domain';
import type {
  RolloutWave,
  WaveFilter,
  WaveNumber,
  WavePreview,
  WaveSendResult,
} from '@/domain/types/people';

/**
 * Rollout waves (M2d.7). Every call needs `wave.manage` (the system administrator only). The
 * browser never receives a token outside demo mode: the real adapter returns counts, the mock adds
 * the simulated links (`delivery: 'simulated'`).
 */
export interface WaveRepository {
  list(): Promise<RolloutWave[]>;
  /** Counts only: never a name. */
  preview(wave: WaveNumber, filter?: WaveFilter): Promise<WavePreview>;
  /** Creates one claim invitation per eligible person (at most 100 per call); audited `wave.opened`. */
  open(wave: WaveNumber, input: { filter?: WaveFilter; confirm: true }): Promise<WaveSendResult>;
  /** Renews the link of an invited person (three reminders at most, seven days apart); audited `wave.reminded`. */
  remind(wave: WaveNumber, input: { filter?: WaveFilter; confirm: true }): Promise<WaveSendResult>;
  /** Audited `wave.closed`. */
  close(wave: WaveNumber): Promise<RolloutWave>;
  /** A person of an open wave, after an email was added; audited `person.claim_sent`. */
  sendOne(personId: ID): Promise<WaveSendResult>;
}
