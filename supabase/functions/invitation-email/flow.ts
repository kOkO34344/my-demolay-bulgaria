/**
 * `POST invitation-email` (signed-in inviter, M4a decision 38). The app has already created or resent
 * the invitation and shows the link itself. This function checks that the caller may invite, that the
 * token is the invitation's own, builds the link from `APP_ORIGINS` and mails the invitation's own
 * address only. Nothing the request says decides where the mail goes or what it links to.
 */
import {
  invitationEmailRequestSchema,
  type InvitationEmailResponse,
} from '../../contracts/functions.ts';
import type { ServiceInvitation } from '../../contracts/services.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError } from '../_shared/core/errors.ts';
import { counterKey, sha256Hex } from '../_shared/core/hmac.ts';
import { pickLocalized, type Language } from '../_shared/core/locale.ts';
import type { Providers } from '../_shared/core/providers/factory.ts';
import { wrapEmail, type EmailBlock } from '../_shared/core/render.ts';
import { callRpc, takeCounter, type RpcClient } from '../_shared/core/signupCounters.ts';
import { renderSystem } from '../_shared/core/templates.ts';
import { requireUser, type ClaimsVerifier } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';

const CALLS_PER_HOUR = 30;
const INVITES_PER_HOUR = 20;
/** `invitation_create` and `invitation_resend` give an invitation 14 days. */
const VALID_DAYS = 14;
const PAGE = 100;

export interface InvitationDeps {
  service: () => RpcClient;
  /** Acts as the caller, so SQL decides what they may see. */
  user: (req: Request) => RpcClient;
  verify: ClaimsVerifier;
  providers: (config: Config) => Providers;
  now?: () => number;
  write?: (line: string) => void;
}

type Invitation = NonNullable<ServiceInvitation>;

/** True when the caller's own `invitation_list` shows the invitation. */
async function listedFor(user: RpcClient, invitation: Invitation): Promise<boolean> {
  for (let offset = 0; ; offset += PAGE) {
    const page = (await callRpc(user, 'invitation_list', {
      p_query: { chapterId: invitation.chapterId, limit: PAGE, offset },
    })) as { items: { id: string }[]; total: number };
    if (page.items.some((item) => item.id === invitation.id)) return true;
    if (page.items.length === 0 || offset + PAGE >= page.total) return false;
  }
}

/** Bulgarian first, English under it: an invitee has no member row and so no language yet. */
function renderInvitation(invitation: Invitation, link: string) {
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

export function invitationEmailHandler(env: Env, deps: InvitationDeps) {
  const now = deps.now ?? Date.now;
  return handle(
    {
      name: 'invitation-email',
      methods: ['POST'],
      origins: allowedOrigins(env),
      schema: invitationEmailRequestSchema,
      ...(deps.write && { write: deps.write }),
    },
    async ({ req, body, log }): Promise<InvitationEmailResponse> => {
      const { userId } = await requireUser(req, deps.verify);
      let config: Config;
      let pepper: string;
      let service: RpcClient;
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
      await take('fn_user', userId, CALLS_PER_HOUR);
      await take('invite', userId, INVITES_PER_HOUR);

      const invitation = (await callRpc(service, 'service_invitation_get', {
        p_id: body.invitationId,
        p_token: body.token,
      })) as ServiceInvitation;
      if (!invitation) throw new EdgeError('edgeErrors.errors.notFound', 404);
      if (invitation.invitedBy !== userId && !(await listedFor(deps.user(req), invitation))) {
        throw new EdgeError('edgeErrors.errors.forbidden', 403);
      }
      if (!invitation.tokenOk) throw new EdgeError('edgeErrors.errors.forbidden', 403);
      if (invitation.status !== 'pending' || Date.parse(invitation.expiresAt) <= now()) {
        throw new EdgeError('edgeErrors.errors.notFound', 404);
      }

      // One mail per token and day: Gmail ignores the idempotency key, so a replay stops here.
      const tokenHash = await sha256Hex(body.token);
      const once = {
        p_kind: 'invite_token',
        p_subject: await counterKey(pepper, 'invite_token', `${invitation.id}:${tokenHash}`),
        p_unit: 'day',
      };
      const claim = (await callRpc(service, 'service_counter_take', { ...once, p_max: 1 })) as {
        allowed: boolean;
      };
      if (!claim.allowed) return { queued: true };

      try {
        await takeCounter(
          service,
          pepper,
          { kind: 'email_day_total', subject: 'all', max: config.EMAIL_DAILY_MAX, unit: 'day' },
          now,
        );
        const link = `${config.appBaseUrl}/invite/${encodeURIComponent(body.token)}`;
        const sent = await providers.email.send({
          to: invitation.email,
          ...renderInvitation(invitation, link),
          idempotencyKey: `invitation:${invitation.id}:${tokenHash.slice(0, 8)}`,
        });
        if (!sent.ok) {
          log.warn('email_failed', { reason: sent.error.code });
          throw new EdgeError('edgeErrors.errors.deliveryFailed', 503);
        }
      } catch (error) {
        // Nothing was sent, so the same call may be made again.
        await callRpc(service, 'service_counter_release', once).catch(() =>
          log.warn('invite_token_release_failed'),
        );
        throw error;
      }
      return { queued: true };
    },
  );
}
