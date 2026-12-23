import {
  invitationListSchema,
  invitationPreviewSchema,
  invitationViewSchema,
} from '@db/contracts/accounts';
import { invitationEmailResponseSchema } from '@db/contracts/functions';

import { NotFoundError } from '@/data/errors';
import type { InvitationRepository } from '@/data/repositories';
import type { Chapter, InvitationInput, InvitationPreview, InvitationView } from '@/domain';

import { isUuid } from '../dto';
import { invokeFunction } from '../functions';
import { fetchAllPages } from '../paging';
import { callRpc, type SupabaseDeps } from '../rpc';
import { createSupabaseChapterRepository } from './chapterRepository';

/** `invitation_list` clamps `limit` to 100. */
const PAGE_SIZE = 100;

type InvitationDto = ReturnType<typeof invitationViewSchema.parse>;

/**
 * The staff view of a row: `invitedBy` is `inviter`, the chapter name is joined from the chapter
 * list, and `token` and `link` exist only in the result of `create` and `resend` (the database keeps
 * a hash; a replayed call answers `null`, which reads as "no link").
 */
function toView(dto: InvitationDto, chapters: readonly Chapter[]): InvitationView {
  const { invitedBy, token, link, ...rest } = dto;
  if (!invitedBy) throw new NotFoundError('invitation', dto.id);
  return {
    ...rest,
    memberType: dto.memberType as InvitationView['memberType'],
    inviter: invitedBy,
    invitedBy: invitedBy.id,
    chapterName: chapters.find((chapter) => chapter.id === dto.chapterId)?.name ?? null,
    ...(token ? { token } : {}),
    ...(link ? { link } : {}),
  };
}

/**
 * Supabase implementation of `InvitationRepository` (M4a.11). After `create` and `resend` the
 * adapter asks the `invitation-email` function to mail the link, fire and forget: it sends the
 * invitation id and the one-time token and never a link (the function builds the link from its own
 * allow-listed origin). The screen always shows the link, so a missing function loses nothing.
 */
export function createSupabaseInvitationRepository(deps: SupabaseDeps): InvitationRepository {
  const chapterRepository = createSupabaseChapterRepository(deps);

  async function present(dto: InvitationDto): Promise<InvitationView> {
    const [view] = await presentMany([dto]);
    if (!view) throw new NotFoundError('invitation', dto.id);
    return view;
  }

  async function presentMany(dtos: InvitationDto[]): Promise<InvitationView[]> {
    const chapters = await chapterRepository.list().catch(() => [] as Chapter[]);
    return deps.signer.signPersonRefs(dtos.map((dto) => toView(dto, chapters)));
  }

  function mail(dto: InvitationDto): void {
    if (!deps.env.functionsEnabled || !dto.token) return;
    void invokeFunction(
      deps,
      'invitation-email',
      { invitationId: dto.id, token: dto.token },
      invitationEmailResponseSchema,
    ).catch(() => undefined);
  }

  return {
    async list() {
      const dtos = await fetchAllPages(
        async ({ offset }) =>
          callRpc(
            deps,
            'invitation_list',
            { p_query: { limit: PAGE_SIZE, offset } },
            { contract: invitationListSchema },
          ),
        { pageSize: PAGE_SIZE },
      );
      return presentMany(dtos);
    },

    async create(input: InvitationInput) {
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
            demId: input.memberType === 'parent' ? null : input.demId,
            childDemId: input.memberType === 'parent' ? input.childDemId : null,
          },
        },
        { audited: true, contract: invitationViewSchema },
      );
      mail(dto);
      return present(dto);
    },

    async revoke(invitationId) {
      if (!isUuid(invitationId)) throw new NotFoundError('invitation', invitationId);
      const dto = await callRpc(
        deps,
        'invitation_revoke',
        { p_id: invitationId },
        {
          audited: true,
          entity: { type: 'invitation', id: invitationId },
          contract: invitationViewSchema,
        },
      );
      return present(dto);
    },

    async resend(invitationId) {
      if (!isUuid(invitationId)) throw new NotFoundError('invitation', invitationId);
      const dto = await callRpc(
        deps,
        'invitation_resend',
        { p_id: invitationId },
        {
          audited: true,
          entity: { type: 'invitation', id: invitationId },
          contract: invitationViewSchema,
        },
      );
      mail(dto);
      return present(dto);
    },

    async preview(token) {
      // The token is a credential: it is sent once, and never put into an error, a key or a log.
      const dto = await callRpc(
        deps,
        'invitation_preview',
        { p_token: token },
        { entity: { type: 'invitation', id: '' }, contract: invitationPreviewSchema },
      );
      // The claim fields are optional in the contract (older answers lack them): staff defaults.
      // The database does not return the claimant's first name, so it is null here.
      return {
        ...dto,
        memberType: dto.memberType as InvitationPreview['memberType'],
        kind: dto.kind ?? 'staff',
        needsBirthDate: dto.needsBirthDate ?? false,
        isMinor: dto.isMinor ?? false,
        underParentConsentAge: dto.underParentConsentAge ?? false,
        requiresParentEmail: dto.requiresParentEmail ?? false,
        firstName: null,
      };
    },
  };
}
