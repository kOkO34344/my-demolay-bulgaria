import { type z } from 'zod';

import {
  invitationListSchema,
  invitationPreviewSchema,
  invitationViewSchema,
} from '@db/contracts/accounts';
import { invitationEmailResponseSchema } from '@db/contracts/functions';

import { NotFoundError } from '@/data/errors';
import type { InvitationRepository } from '@/data/repositories';
import type { InvitationPreview, InvitationView, LocalizedText } from '@/domain';

import { isUuid } from '../dto';
import { invokeFunction } from '../functions';
import { fetchAllPages } from '../paging';
import { callRpc, type SupabaseDeps } from '../rpc';
import { createSupabaseChapterRepository } from './chapterRepository';

/** `invitation_list` pages hold at most 100 rows; the list never collects more than 500. */
const PAGE_SIZE = 100;
const MAX_INVITATIONS = 500;

type InvitationDto = z.output<typeof invitationViewSchema>;

/**
 * Supabase implementation of `InvitationRepository` (M4a.11). The database keeps only a hash of
 * the token: `token` and `link` exist only in the result of `create` and `resend` (the list has
 * empty strings, and its screen shows no copy-link button). After `create` or `resend` the
 * function `invitation-email` is invoked with `{ invitationId, token }` (never the link),
 * fire-and-forget: the screen always shows the link, so a missing function loses nothing.
 */
export function createSupabaseInvitationRepository(deps: SupabaseDeps): InvitationRepository {
  const chapters = createSupabaseChapterRepository(deps);

  async function chapterNames(): Promise<Map<string, LocalizedText>> {
    try {
      return new Map((await chapters.list()).map((chapter) => [chapter.id, chapter.name]));
    } catch {
      return new Map();
    }
  }

  async function toView(
    dto: InvitationDto,
    names: Map<string, LocalizedText>,
  ): Promise<InvitationView> {
    const { invitedBy, token, link, ...rest } = dto;
    const inviter = invitedBy
      ? await deps.signer.signPersonRefs(invitedBy)
      : { id: '', displayName: { en: 'Member', bg: 'Член' }, avatarUrl: null };
    return {
      ...rest,
      invitedBy: inviter.id,
      inviter,
      chapterName: names.get(dto.chapterId) ?? null,
      token: token ?? '',
      link: link ?? '',
    } as unknown as InvitationView;
  }

  /** Sends the one-time token to the email function, never waiting for it and never failing. */
  function mail(view: InvitationView): void {
    if (!deps.env.functionsEnabled || !view.token) return;
    void invokeFunction(
      deps,
      'invitation-email',
      { invitationId: view.id, token: view.token },
      invitationEmailResponseSchema,
    ).catch(() => undefined);
  }

  async function command(name: string, id: string, mailIt: boolean): Promise<InvitationView> {
    if (!isUuid(id)) throw new NotFoundError('invitation', id);
    const dto = await callRpc(
      deps,
      name,
      { p_id: id },
      { audited: true, entity: { type: 'invitation', id }, contract: invitationViewSchema },
    );
    const view = await toView(dto, await chapterNames());
    if (mailIt) mail(view);
    return view;
  }

  return {
    async list() {
      const items = await fetchAllPages(
        (request) =>
          callRpc(
            deps,
            'invitation_list',
            { p_query: { limit: request.pageSize, offset: request.offset } },
            { contract: invitationListSchema },
          ),
        { pageSize: PAGE_SIZE, maxItems: MAX_INVITATIONS },
      );
      const names = await chapterNames();
      return Promise.all(items.map((dto) => toView(dto, names)));
    },

    async create(input) {
      const dto = await callRpc(
        deps,
        'invitation_create',
        {
          p: {
            email: input.email,
            firstName: input.firstName,
            lastName: input.lastName,
            memberType: input.memberType,
            chapterId: input.chapterId,
            demId: input.demId,
            childDemId: input.childDemId,
          },
        },
        { audited: true, contract: invitationViewSchema },
      );
      const view = await toView(dto, await chapterNames());
      mail(view);
      return view;
    },

    revoke: (invitationId) => command('invitation_revoke', invitationId, false),

    resend: (invitationId) => command('invitation_resend', invitationId, true),

    async preview(token) {
      // The token is a credential: it goes to SQL only, never into an error or a log.
      const dto = await callRpc(
        deps,
        'invitation_preview',
        { p_token: token },
        { contract: invitationPreviewSchema },
      );
      return dto as unknown as InvitationPreview;
    },
  };
}
