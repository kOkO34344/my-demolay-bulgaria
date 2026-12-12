import { UserPlusIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { can, usePolicy, useSubject } from '@/auth';
import { PageHeader, PageStack } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useChapters, useMembers } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { MemberDrawer } from '../components/MemberDrawer';
import { MemberFilters } from '../components/MemberFilters';
import { MemberRoster } from '../components/MemberRoster';
import {
  DEFAULT_MEMBER_URL_STATE,
  hasActiveMemberFilters,
  parseMemberQuery,
  serializeMemberQuery,
  toMemberListQuery,
  type MemberUrlState,
} from '../memberQuery';

/**
 * Member roster for people who hold `member.access.manage`: search and filters in the URL, a
 * paginated table, and a drawer (`?member=<userId>`) with the account, roles, history and the
 * audited status actions. There are no messaging controls anywhere.
 */
export default function MemberManagementPage() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const subject = useSubject();
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseMemberQuery(params), [params]);
  const members = useMembers(toMemberListQuery(state));
  const chapters = useChapters();

  const managedChapters = useMemo(
    () =>
      (chapters.data ?? []).filter((chapter) =>
        can(subject, 'member.access.manage', { chapterId: chapter.id }),
      ),
    [chapters.data, subject],
  );

  const update = (patch: Partial<MemberUrlState>, options?: { replace?: boolean }) => {
    setParams(serializeMemberQuery({ ...state, ...patch }), options);
  };
  const changeFilters = (patch: Partial<MemberUrlState>) => update({ ...patch, page: 1 });
  const total = members.data?.total;

  return (
    <>
      <PageHeader
        title={t('nav.memberManagement')}
        description={t('members.description')}
        actions={
          policy.canInviteAnywhere() ? (
            <Button asChild variant="outline">
              <Link to={paths.invitations()}>
                <UserPlusIcon aria-hidden="true" />
                {t('members.invite')}
              </Link>
            </Button>
          ) : null
        }
      />
      <PageStack>
        <MemberFilters
          state={state}
          onChange={changeFilters}
          onClear={() =>
            update({ ...DEFAULT_MEMBER_URL_STATE, member: state.member }, { replace: true })
          }
          chapters={managedChapters}
        />
        <p role="status" className="text-sm text-muted-foreground">
          {total === undefined ? '' : t('members.count', { count: total })}
        </p>
        <MemberRoster
          page={members.data}
          isLoading={members.isPending}
          error={members.error}
          onRetry={() => void members.refetch()}
          filtersActive={hasActiveMemberFilters(state)}
          onClearFilters={() =>
            update({ ...DEFAULT_MEMBER_URL_STATE, member: state.member }, { replace: true })
          }
          showChapter={managedChapters.length > 1}
          onPageChange={(page) => update({ page })}
          onOpen={(userId) => update({ member: userId })}
        />
      </PageStack>
      <MemberDrawer
        userId={state.member}
        onClose={() => update({ member: null }, { replace: true })}
      />
    </>
  );
}
