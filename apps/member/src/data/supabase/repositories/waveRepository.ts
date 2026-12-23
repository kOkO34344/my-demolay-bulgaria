import { wavePreviewSchema, waveCloseSchema, wavesListSchema } from '@db/contracts/people';
import { claimSendResponseSchema, type ClaimSendRequest } from '@db/contracts/functions';

import { NotFoundError } from '@/data/errors';
import type { WaveRepository } from '@/data/repositories';
import { currentRequestId, newRequestId } from '@/data/requestId';
import type { WaveFilter, WaveNumber, WaveSendResult } from '@/domain/types/people';

import { isUuid } from '../dto';
import { invokeFunction } from '../functions';
import { toRolloutWave, toWavePreview } from '../peopleDto';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `WaveRepository` (M2d.9). Opening, reminding and "Send link now" go
 * through the `claim-send` function, which creates the links and mails them: the browser gets
 * counts and never a token. Everything needs `wave.manage` (the database and the function check).
 */
export function createSupabaseWaveRepository(deps: SupabaseDeps): WaveRepository {
  const list = async () => {
    const rows = await callRpc(deps, 'waves_list', {}, { contract: wavesListSchema });
    return rows.map(toRolloutWave);
  };

  async function send(
    request: Omit<ClaimSendRequest, 'requestId'>,
    requestId: string,
  ): Promise<WaveSendResult> {
    const answer = await invokeFunction(
      deps,
      'claim-send',
      { ...request, requestId },
      claimSendResponseSchema,
    );
    return {
      wave: answer.wave as WaveNumber,
      sent: answer.sent,
      skipped: answer.skipped + answer.failed,
      delivery: 'email',
    };
  }

  const body = (
    wave: WaveNumber,
    filter: WaveFilter | undefined,
    reminder: boolean,
  ): Omit<ClaimSendRequest, 'requestId'> => ({
    wave,
    ...(reminder ? { reminder: true } : {}),
    ...(filter?.chapterId ? { chapterId: filter.chapterId } : {}),
    ...(filter?.personIds && filter.personIds.length > 0 ? { personIds: filter.personIds } : {}),
  });

  return {
    list,

    async preview(wave, filter) {
      const dto = await callRpc(
        deps,
        'wave_preview',
        { p_wave: wave, p_filter: filter?.chapterId ? { chapterId: filter.chapterId } : {} },
        { entity: { type: 'wave', id: String(wave) }, contract: wavePreviewSchema },
      );
      return toWavePreview(dto);
    },

    // The ambient request id is read first, before anything is awaited.
    open(wave, input) {
      const requestId = currentRequestId() ?? newRequestId();
      return send(body(wave, input.filter, false), requestId);
    },

    remind(wave, input) {
      const requestId = currentRequestId() ?? newRequestId();
      return send(body(wave, input.filter, true), requestId);
    },

    async close(wave) {
      await callRpc(
        deps,
        'wave_close',
        { p_wave: wave },
        { audited: true, entity: { type: 'wave', id: String(wave) }, contract: waveCloseSchema },
      );
      const row = (await list()).find((item) => item.wave === wave);
      if (!row) throw new NotFoundError('wave', String(wave));
      return row;
    },

    sendOne(personId) {
      const requestId = currentRequestId() ?? newRequestId();
      if (!isUuid(personId)) return Promise.reject(new NotFoundError('person', personId));
      // The function reads the person's own wave: no wave in the body.
      return send({ personIds: [personId] }, requestId);
    },
  };
}
