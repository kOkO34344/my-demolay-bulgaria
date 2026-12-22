import { appendAudit, db, type PersonRecordRow } from '@/data/store';
import {
  CLAIM_TTL_DAYS,
  type ID,
  type Invitation,
  type MemberType,
  type Subject,
} from '@/domain';
import { isMinor } from '@/domain/rules/people';
import {
  WAVE_BATCH_MAX,
  isRemindable,
  isWaveEligible,
  type WaveCandidate,
} from '@/domain/rules/waves';
import type {
  SimulatedClaimLink,
  WaveFilter,
  WaveNumber,
  WaveSendResult,
} from '@/domain/types/people';
import { isDemoModeEnabled } from '@/auth/subject';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';
import { paths } from '@/lib/routes';

import { newLinkToken } from './invitations';
import { auditText, contactOf, summaryOf } from './people';

/** The people of a wave, narrowed by the filter (a chapter, or at most five named people). */
export function peopleOfWave(wave: WaveNumber, filter: WaveFilter | undefined): PersonRecordRow[] {
  const named = filter?.personIds ? new Set(filter.personIds) : null;
  return db
    .find('personRecords', (p) => p.rolloutWave === wave)
    .filter((p) => !filter?.chapterId || p.chapterId === filter.chapterId)
    .filter((p) => !named || named.has(p.id))
    .sort((a, b) => a.importKey.localeCompare(b.importKey));
}

export function candidateOf(person: PersonRecordRow, now: Date): WaveCandidate {
  const summary = summaryOf(person, now);
  return {
    wave: person.rolloutWave,
    claimState: summary.claimState,
    hasEmail: summary.hasEmail,
    isMinor: summary.isMinor,
    chapterId: person.chapterId,
    claimSentAt: person.claimSentAt,
    claimSendCount: person.claimSendCount,
  };
}

function simulatedLink(personId: ID, invitation: Invitation): SimulatedClaimLink {
  return { personId, invitationId: invitation.id, link: paths.invite(invitation.token) };
}

function expiry(now: Date): string {
  return new Date(now.getTime() + CLAIM_TTL_DAYS * 86_400_000).toISOString();
}

/** A new pending `claim` invitation bound to the person; names and ID prefilled. */
function createClaimInvitation(person: PersonRecordRow, actor: Subject, now: Date): Invitation {
  const contact = contactOf(person);
  const invitation: Invitation = {
    id: createId('inv'),
    token: newLinkToken(),
    kind: 'claim',
    personId: person.id,
    childUserId: null,
    email: contact.email ?? '',
    firstName: person.firstNameEn,
    lastName: person.lastNameEn,
    memberType: person.memberType as MemberType,
    chapterId: person.chapterId,
    demId: person.demId,
    childDemId: null,
    invitedBy: actor.userId,
    // Adults open at once; a minor waits for the administrator's check of both accounts. An unknown
    // birth date reads as adult here: a date that makes the claimant a minor undoes it at sign-up.
    preApproved: !(contact.birthDate && isMinor(contact.birthDate, now)),
    createdAt: now.toISOString(),
    expiresAt: expiry(now),
    status: 'pending',
    acceptedAt: null,
    acceptedUserId: null,
    revokedAt: null,
  };
  return invitation;
}

export interface SendOptions {
  wave: WaveNumber;
  filter?: WaveFilter | undefined;
  reminder: boolean;
  /** "Send link now" for one person: audited as `person.claim_sent` with the person's id. */
  single?: boolean;
}

/**
 * `service_wave_claim_batch`: opens (a new pending invitation per eligible person) or reminds (a new
 * link for a pending invitation, at most three reminders, seven days apart). At most
 * `WAVE_BATCH_MAX` people per call; one audit row per call with counts only.
 */
export function sendClaimBatch(subject: Subject, options: SendOptions): WaveSendResult {
  const now = clock.now();
  const people = peopleOfWave(options.wave, options.filter);
  const chosen = people
    .filter((p) =>
      options.reminder
        ? isRemindable(candidateOf(p, now), now)
        : isWaveEligible(candidateOf(p, now)),
    )
    .slice(0, WAVE_BATCH_MAX);
  const links: SimulatedClaimLink[] = [];

  db.transaction(() => {
    for (const person of chosen) {
      let invitation: Invitation;
      if (options.reminder) {
        const current = db.find(
          'invitations',
          (i) => i.kind === 'claim' && i.personId === person.id && i.status === 'pending',
        )[0];
        if (!current) continue;
        invitation = { ...current, token: newLinkToken(), expiresAt: expiry(now) };
      } else {
        invitation = createClaimInvitation(person, subject, now);
      }
      db.upsert('invitations', invitation);
      db.upsert('personRecords', {
        ...person,
        claimSentAt: now.toISOString(),
        claimSendCount: person.claimSendCount + 1,
        updatedAt: now.toISOString(),
      });
      links.push(simulatedLink(person.id, invitation));
    }
    const single = options.single ? links[0] : undefined;
    appendAudit(subject, {
      action: single ? 'person.claim_sent' : options.reminder ? 'wave.reminded' : 'wave.opened',
      entityType: single ? 'person' : 'wave',
      entityId: single ? single.personId : String(options.wave),
      chapterId: null,
      summary: single
        ? auditText('Sent a claim link', 'Изпратена връзка за заявяване')
        : options.reminder
        ? auditText('Sent a wave reminder', 'Изпратено напомняне за вълна')
        : auditText('Opened a rollout wave', 'Отворена вълна на пускане'),
      metadata: { wave: options.wave, count: links.length },
    });
  });

  const demo = isDemoModeEnabled();
  return {
    wave: options.wave,
    sent: links.length,
    skipped: people.length - links.length,
    delivery: demo ? 'simulated' : 'email',
    ...(demo ? { links } : {}),
  };
}
