import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { StatusBadge } from '@/components/common/Badges';
import { useChapterName } from '@/components/common/useChapterName';
import type { MemberSummary } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

/**
 * A roster row for staff: name (opens the roster drawer), chapter, member type and account status as
 * text. Nothing else: no avatar, roles, last sign-in, contact data or birth date.
 */
export function RosterPersonResult({ member }: { member: MemberSummary }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const chapter = chapterName(member.chapterId);
  return (
    <li className="flex min-w-0 flex-col gap-1 px-4 py-3">
      <Link
        to={paths.members({ member: member.userId })}
        className="w-fit max-w-full rounded-sm font-semibold break-words underline-offset-4 focus-ring hover:underline"
      >
        {text(member.displayName)}
      </Link>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        {chapter ? (
          <span>
            <span className="sr-only">{t('search.result.chapter')}: </span>
            {chapter}
          </span>
        ) : null}
        <span>
          <span className="sr-only">{t('search.result.memberType')}: </span>
          {t(labelKeys.memberType(member.memberType))}
        </span>
        <StatusBadge kind="account" status={member.status} />
      </div>
    </li>
  );
}
