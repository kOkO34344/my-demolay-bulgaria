/**
 * Takes the head of the audit hash chain and mails it out, so a copy exists that nobody with access
 * to the database can rewrite. A broken chain is reported to the alert addresses.
 */
import { auditCheckpointSchema, type CheckpointDelivery } from '../../../contracts/services.ts';
import { renderAuditAlert, renderCheckpointEmail } from '../../_shared/core/checkpointMessage.ts';
import { callRpc } from '../../_shared/core/signupCounters.ts';
import { sendToOwner, utcDate, type Job } from './types.ts';

export const auditCheckpoint: Job = async (context) => {
  const { database, config } = context;
  const checkpoint = auditCheckpointSchema.parse(
    await callRpc(database, 'audit_checkpoint_take', {}),
  );
  // SQL already refuses a head that went backwards; checked again here, where the alert is sent.
  const chainOk =
    checkpoint.chainOk &&
    (checkpoint.previous === null || checkpoint.seq >= checkpoint.previous.seq);
  const date = utcDate(checkpoint.takenAt);

  const copy = await sendToOwner(
    context,
    config.AUDIT_CHECKPOINT_EMAIL_TO,
    renderCheckpointEmail({ date, seq: checkpoint.seq, rowHash: checkpoint.rowHash, chainOk }),
    `checkpoint:${checkpoint.id}`,
  );
  const delivery: CheckpointDelivery =
    copy.sent > 0 ? 'email' : copy.failed > 0 ? 'failed' : 'none';

  let alerted = false;
  if (!chainOk) {
    const alert = await sendToOwner(
      context,
      config.ALERT_EMAIL_TO,
      renderAuditAlert({ date, seq: checkpoint.firstBadSeq ?? checkpoint.seq }),
      `alert-audit:${checkpoint.id}`,
    );
    alerted = alert.sent > 0;
  }

  await callRpc(database, 'audit_checkpoint_mark', {
    p_id: checkpoint.id,
    p_delivery: delivery,
  });
  return {
    // No address configured is a setting, not a failure: `delivery: none` shows it.
    ok: chainOk && delivery !== 'failed',
    summary: {
      seq: checkpoint.seq,
      chainOk,
      delivery,
      sent: copy.sent,
      failed: copy.failed,
    },
    alerted,
  };
};
