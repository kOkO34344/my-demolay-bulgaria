/**
 * Who may call what on a running full stack: the service functions of M4b answer only to the service
 * role, the service role cannot act as a person, and the anon key opens no scheduler endpoint.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import {
  fn,
  local,
  persona,
  rest,
  running,
  serviceKey,
  tokenOf,
} from '../../tools/functions-stack';

const uuid = '00000000-0000-4000-8000-000000000000';

/** Every function of band 92 with arguments PostgREST can match (so a refusal is about the grant). */
const SERVICE_FUNCTIONS: Record<string, Record<string, unknown>> = {
  outbox_claim: {},
  outbox_claim_digests: { p_period: 'daily' },
  outbox_complete: { p_ids: [uuid], p_outcome: 'sent' },
  service_counter_take: { p_kind: 'x', p_subject: 'a'.repeat(64), p_max: 1 },
  service_counter_release: { p_kind: 'x', p_subject: 'a'.repeat(64) },
  service_invitation_email: { p_token: 'x' },
  service_invitation_get: { p_id: uuid, p_token: 'x' },
  service_member_exists: { p_user_id: uuid },
  service_member_language: { p_user_id: uuid },
  service_orphan_auth_user_ids: {},
  service_gate_probe: { p_user_id: uuid },
  audit_checkpoint_take: {},
  audit_checkpoint_mark: { p_id: 1, p_delivery: 'none' },
  storage_orphans: { p_bucket: 'avatars' },
  watermark_leftovers: {},
  resource_uploads_expired: {},
  resource_uploads_forget: { p_ids: [uuid] },
  service_purge_registry_rows: {},
  purge_service_data: {},
  job_run_record: { p_job: 'purge', p_ok: true },
};

describe.skipIf(!running)('grants of the service functions', () => {
  let member: string;

  beforeAll(async () => {
    member = await tokenOf('u-admin');
  });

  it.each(Object.entries(SERVICE_FUNCTIONS))(
    'refuses %s to anon and to a signed-in administrator',
    async (name, args) => {
      for (const token of [undefined, member]) {
        const answer = await rest(name, { body: args, token });
        expect([401, 403]).toContain(answer.status);
        expect(answer.body.code).toBe('42501');
      }
    },
  );

  it('gives the service key no person: user-level RPCs refuse it', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['request_resource_download', { p_id: uuid }],
      ['invitation_create', { p: {} }],
      [
        'set_member_status',
        { p_user_id: persona('u-member').id, p_to: 'suspended', p_reason: 'No person here' },
      ],
    ];
    for (const [name, args] of calls) {
      const answer = await rest(name, { body: args, apikey: serviceKey, token: serviceKey });
      expect([401, 403]).toContain(answer.status);
    }
  });

  it.each(['send-outbox', 'scheduled'])('refuses %s without a key', async (name) => {
    for (const headers of [undefined, { 'x-dm-cron-key': local.SINK_VIEW_TOKEN ?? '' }]) {
      const answer = await fn(name, { headers, body: {} });
      expect(answer.status).toBe(401);
      expect(answer.body).toMatchObject({ error: { key: 'edgeErrors.errors.unauthorized' } });
    }
  });
});
