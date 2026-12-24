/**
 * `POST claim-send` (a signed-in system administrator, M2d.9). Opens a rollout wave, reminds its
 * invited people, or sends one person's link now. The caller's JWT is verified and must hold
 * `system.manage`; the service key then asks `service_wave_claim_batch` for the links (a raw token
 * exists only in that answer) and mails each one to the address on its own invitation. The answer
 * holds counts only. Nothing that identifies a person (an address, a name, a link, a token) is
 * ever logged or answered.
 */
import {
  claimSendRequestSchema,
  type ClaimSendRequest,
  type ClaimSendResponse,
} from '../../contracts/functions.ts';
import { claimBatchSchema } from '../../contracts/people.ts';
import type { ServiceInvitation } from '../../contracts/services.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError, type PostgrestLike } from '../_shared/core/errors.ts';
import { sha256Hex } from '../_shared/core/hmac.ts';
import { pickLocalized, type Language } from '../_shared/core/locale.ts';
import type { Providers } from '../_shared/core/providers/factory.ts';
import { wrapEmail, type EmailBlock } from '../_shared/core/render.ts';
import { callRpc, takeCounter, type RpcClient } from '../_shared/core/signupCounters.ts';
import { renderSystem } from '../_shared/core/templates.ts';
import { requireUser, type ClaimsVerifier } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';

/** Calls per hour and administrator: opening, reminding and "Send link now" together. */
export const CALLS_PER_HOUR = 30;
/** `service_wave_claim_batch` gives a claim link 30 days (`CLAIM_TTL_DAYS`). */
export const VALID_DAYS = 30;

/** The service client: RPCs, and the one table read that finds a person's wave. */
export interface ServiceDb extends RpcClient {
  from(table: string): {
    select(columns: string): {
      in(
        column: string,
        values: string[],
      ): PromiseLike<{ data: unknown; error: PostgrestLike | null }>;
    };
  };
}

export interface ClaimSendDeps {
  service: () => ServiceDb;
  /** Acts as the caller, so SQL says what the caller may do. */
  user: (req: Request) => RpcClient;
  verify: ClaimsVerifier;
  providers: (config: Config) => Providers;
  now?: () => number;
  write?: (line: string) => void;
}

type Invitation = NonNullable<ServiceInvitation>;

/** Bulgarian first, English under it: an invitee has no member row and so no language yet. */
export function renderClaim(invitation: Invitation, link: string) {
  const block = (language: Language) => {
    const template = renderSystem('invitation', language, {
      inviter: pickLocalized(invitation.inviterName, language),
      chapter: pickLocalized(invitation.chapterName, language),
      days: VALID_DAYS,
    });
    const content: EmailBlock = {
      lang: language,
      paragraphs: [template.intro, template.expires, template.ignore],
      button: { label: template.button, url: link },
      footer: [template.footer],
    };
    return { template, content };
  };
  const bg = block('bg');
  return wrapEmail({
    ...bg.content,
    subject: bg.template.subject,
    preheader: bg.template.preheader,
    alternate: block('en').content,
  });
}

/** The one wave of the named people (the "Send link now" action has none in its body). */
async function waveOf(service: ServiceDb, personIds: string[]): Promise<number> {
  const { data, error } = await service
    .from('person_records')
    .select('rollout_wave')
    .in('id', personIds);
  if (error) throw new EdgeError('edgeErrors.errors.serverError', 500);
  const waves = new Set(
    ((data ?? []) as Array<{ rollout_wave: number | null }>).map((row) => row.rollout_wave),
  );
  const [wave] = [...waves];
  if (waves.size !== 1 || typeof wave !== 'number') {
    // Unknown people, people with no wave, or people of different waves.
    throw new EdgeError('edgeErrors.errors.notFound', 404);
  }
  return wave;
}

export function claimSendHandler(env: Env, deps: ClaimSendDeps) {
  const now = deps.now ?? Date.now;
  return handle(
    {
      name: 'claim-send',
      methods: ['POST'],
      origins: allowedOrigins(env),
      schema: claimSendRequestSchema,
      ...(deps.write && { write: deps.write }),
    },
    async ({ req, body, log }): Promise<ClaimSendResponse> => {
      const { userId } = await requireUser(req, deps.verify);
      let config: Config;
      let pepper: string;
      let service: ServiceDb;
      let providers: Providers;
      try {
        config = loadConfig(env);
        if (!config.CODE_HMAC_PEPPER) throw new Error('CODE_HMAC_PEPPER');
        pepper = config.CODE_HMAC_PEPPER;
        service = deps.service();
        providers = deps.providers(config);
      } catch {
        log.error('configuration_invalid');
        throw new EdgeError('edgeErrors.errors.notConfigured', 503);
      }
      const take = (kind: string, subject: string, max: number) =>
        takeCounter(service, pepper, { kind, subject, max, unit: 'hour' }, now);

      // Who may do this is decided before anything is counted or created.
      const allowed = await callRpc(deps.user(req), 'can_i', { p: 'system.manage' });
      if (allowed !== true) throw new EdgeError('edgeErrors.errors.forbidden', 403);
      await take('fn_user', userId, CALLS_PER_HOUR);

      const request: ClaimSendRequest = body;
      const wave = request.wave ?? (await waveOf(service, request.personIds ?? []));
      const filter: Record<string, unknown> = {
        ...(request.reminder ? { reminder: true } : {}),
        ...(request.chapterId ? { chapterId: request.chapterId } : {}),
        ...(request.personIds ? { personIds: request.personIds } : {}),
      };
      // The audit request id makes a repeat of the same call a replay: SQL answers no links.
      const batch = claimBatchSchema.parse(
        await callRpc(service, 'service_wave_claim_batch', {
          p_wave: wave,
          p_actor: userId,
          p_filter: filter,
          p_request_id: request.requestId,
        }),
      );

      let sent = 0;
      let failed = 0;
      let capped = false;
      for (const item of batch) {
        // A link that cannot be mailed is counted, never thrown: the others still go out, and a
        // reminder renews the link of the one that failed.
        let delivered = false;
        try {
          if (!capped) {
            await takeCounter(
              service,
              pepper,
              { kind: 'email_day_total', subject: 'all', max: config.EMAIL_DAILY_MAX, unit: 'day' },
              now,
            );
            const invitation = (await callRpc(service, 'service_invitation_get', {
              p_id: item.invitationId,
              p_token: item.token,
            })) as ServiceInvitation;
            if (invitation?.tokenOk && invitation.status === 'pending') {
              const link = `${config.appBaseUrl}/invite/${encodeURIComponent(item.token)}`;
              const answer = await providers.email.send({
                to: invitation.email,
                ...renderClaim(invitation, link),
                idempotencyKey: `claim:${item.invitationId}:${(await sha256Hex(item.token)).slice(0, 8)}`,
              });
              delivered = answer.ok;
              if (!answer.ok) log.warn('email_failed', { reason: answer.error.code });
            }
          }
        } catch (error) {
          if (error instanceof EdgeError && error.status === 429) capped = true;
          log.warn('email_failed', { reason: error instanceof EdgeError ? error.key : 'unknown' });
        }
        if (delivered) sent += 1;
        else failed += 1;
      }

      const skipped = request.personIds ? Math.max(request.personIds.length - batch.length, 0) : 0;
      log.info('claim_batch', {
        wave,
        reminder: request.reminder === true,
        created: batch.length,
        sent,
        failed,
        skipped,
      });
      return { wave, sent, failed, skipped, delivery: 'email' };
    },
  );
}
