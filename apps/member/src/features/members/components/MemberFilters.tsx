import { useTranslation } from 'react-i18next';

import { FilterSelect, SearchInput, type FilterOption } from '@/components/common';
import { Button } from '@/components/ui/button';
import { ACCOUNT_STATUSES, MEMBER_TYPES, ROLES, type Chapter } from '@/domain';
import { labelKeys, useLocalized } from '@/i18n/public';

import { hasActiveMemberFilters, type MemberUrlState } from '../memberQuery';

export interface MemberFiltersProps {
  state: MemberUrlState;
  /** Changing any filter resets the page; the page owns that rule. */
  onChange: (patch: Partial<MemberUrlState>) => void;
  onClear: () => void;
  /** Chapters the viewer may pick from; the chapter filter is shown only when there are several. */
  chapters: Chapter[];
}

/** Search and filters of the roster. Everything lives in the URL (see memberQuery.ts). */
export function MemberFilters({ state, onChange, onClear, chapters }: MemberFiltersProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();

  const statusOptions: FilterOption<MemberUrlState['status']>[] = [
    { value: 'all', label: t('members.filters.allStatuses') },
    ...ACCOUNT_STATUSES.map((status) => ({
      value: status,
      label: t(labelKeys.accountStatus(status)),
    })),
  ];
  const typeOptions: FilterOption<MemberUrlState['memberType']>[] = [
    { value: 'all', label: t('members.filters.allTypes') },
    ...MEMBER_TYPES.map((type) => ({ value: type, label: t(labelKeys.memberType(type)) })),
  ];
  const roleOptions: FilterOption<MemberUrlState['role']>[] = [
    { value: 'all', label: t('members.filters.allRoles') },
    ...ROLES.map((role) => ({ value: role, label: t(labelKeys.role(role)) })),
  ];
  const chapterOptions: FilterOption<string>[] = [
    { value: 'all', label: t('members.filters.allChapters') },
    ...chapters.map((chapter) => ({ value: chapter.id, label: text(chapter.name) })),
  ];

  return (
    <search
      aria-label={t('members.filters.label')}
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      <SearchInput
        className="sm:col-span-2 lg:col-span-4"
        value={state.q}
        onChange={(q) => onChange({ q })}
        label={t('members.search.label')}
        placeholder={t('members.search.placeholder')}
      />
      <FilterSelect
        label={t('members.filters.status')}
        value={state.status}
        onValueChange={(status) => onChange({ status })}
        options={statusOptions}
      />
      <FilterSelect
        label={t('members.filters.memberType')}
        value={state.memberType}
        onValueChange={(memberType) => onChange({ memberType })}
        options={typeOptions}
      />
      <FilterSelect
        label={t('members.filters.role')}
        value={state.role}
        onValueChange={(role) => onChange({ role })}
        options={roleOptions}
      />
      {chapters.length > 1 ? (
        <FilterSelect
          label={t('members.filters.chapter')}
          value={state.chapter}
          onValueChange={(chapter) => onChange({ chapter })}
          options={chapterOptions}
        />
      ) : null}
      {hasActiveMemberFilters(state) ? (
        <Button variant="ghost" className="self-end justify-self-start" onClick={onClear}>
          {t('common.actions.clearFilters')}
        </Button>
      ) : null}
    </search>
  );
}
