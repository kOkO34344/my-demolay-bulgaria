import { useTranslation } from 'react-i18next';

import { useSubject } from '@/auth';
import {
  DateTime,
  ImportedPositionLabel,
  InfoNotice,
  KeyValueList,
  RoleBadge,
  SectionCard,
  UserAvatar,
  useChapterName,
} from '@/components/common';
import type { CurrentMember } from '@/domain';
import { labelKeys, useLocalized } from '@/i18n/public';

/** Who you are in the organisation. Everything here is managed elsewhere, so it is read-only. */
export function ProfileSummaryCard({ member }: { member: CurrentMember }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const subject = useSubject();
  const roles = subject?.roles ?? [];
  const isParent = member.memberType === 'parent';

  return (
    <SectionCard id="summary" title={t('profile.summary.title')}>
      <div className="mb-4 flex items-center gap-3">
        <UserAvatar
          name={member.displayName}
          seed={member.userId}
          src={member.avatarUrl}
          size="xl"
        />
        <div className="min-w-0">
          <p className="text-lg font-semibold break-words">{text(member.displayName)}</p>
          <p className="text-sm text-muted-foreground">{chapterName(member.chapterId)}</p>
        </div>
      </div>
      <KeyValueList
        layout="stacked"
        items={[
          {
            id: 'position',
            label: t('profile.summary.position'),
            value: <ImportedPositionLabel position={member.importedPosition} layout="stacked" />,
          },
          {
            id: 'memberType',
            label: t('profile.summary.memberType'),
            value: t(labelKeys.memberType(member.memberType)),
          },
          {
            id: 'role',
            label: t('profile.summary.role'),
            hidden: roles.length === 0,
            value: (
              <span className="flex flex-wrap gap-2">
                {roles.map((r) => (
                  <RoleBadge key={`${r.role}-${r.scope.level}`} role={r.role} />
                ))}
              </span>
            ),
          },
          {
            id: 'demId',
            label: t('profile.summary.demId'),
            value: member.demId,
            hidden: isParent || !member.demId,
          },
          {
            id: 'children',
            label: t('profile.summary.linkedChildren'),
            hidden: !isParent || member.linkedMembers.length === 0,
            value: (
              <ul className="flex flex-wrap gap-2">
                {member.linkedMembers.map((child) => (
                  <li
                    key={child.id}
                    className="rounded-full border bg-card px-3 py-1 text-sm font-medium"
                  >
                    {text(child.displayName)}
                  </li>
                ))}
              </ul>
            ),
          },
          {
            id: 'since',
            label: t('profile.summary.memberSince'),
            value: <DateTime value={`${member.joinedAt}T12:00:00.000Z`} format="dateLong" />,
          },
        ]}
      />
      <InfoNotice tone="neutral" className="mt-4">
        {t('profile.summary.notEditable')}
      </InfoNotice>
    </SectionCard>
  );
}
