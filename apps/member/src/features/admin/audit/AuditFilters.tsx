import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { FilterSelect, SearchInput, type FilterOption } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AUDIT_ACTIONS, ENTITY_TYPES, type Chapter, type EntityType } from '@/domain';
import { useLocalized } from '@/i18n/public';

import {
  actionGroups,
  auditActionLabel,
  auditEntityLabel,
  auditGroupLabel,
  hasActiveAuditFilters,
  isAuditRangeInvalid,
  type AuditUrlState,
} from './auditView';

const ALL = 'all';

export interface AuditFiltersProps {
  state: AuditUrlState;
  onChange: (patch: Partial<AuditUrlState>) => void;
  onClear: () => void;
  chapters: readonly Chapter[];
  /** Display name of the actor filter (from the rows in view), or null. */
  actorName: string | null;
}

/** Search, action, item type, chapter, actor chip and date range. All of it lives in the URL. */
export function AuditFilters({ state, onChange, onClear, chapters, actorName }: AuditFiltersProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const rangeInvalid = isAuditRangeInvalid(state);

  const actionOptions: FilterOption<string>[] = [
    { value: ALL, label: t('adminAudit.filters.allActions') },
    ...actionGroups().map((group) => ({ value: group, label: auditGroupLabel(group, t) })),
    ...AUDIT_ACTIONS.map((action) => ({ value: action, label: auditActionLabel(action, t) })),
  ];
  const entityOptions: FilterOption<string>[] = [
    { value: ALL, label: t('adminAudit.filters.allEntityTypes') },
    ...ENTITY_TYPES.map((type) => ({ value: type, label: auditEntityLabel(type, t) })),
  ];
  const chapterOptions: FilterOption<string>[] = [
    { value: ALL, label: t('adminAudit.filters.allChapters') },
    { value: 'national', label: t('adminAudit.filters.national') },
    ...chapters.map((chapter) => ({ value: chapter.id, label: text(chapter.name) })),
  ];
  // A chapter id from the URL that is not in the list still shows as selected.
  if (!chapterOptions.some((option) => option.value === state.chapter)) {
    chapterOptions.push({ value: state.chapter, label: state.chapter });
  }
  const actor = actorName ?? t('adminAudit.filters.unknownActor');

  return (
    <div className="flex flex-col gap-3" role="group" aria-label={t('adminAudit.filters.label')}>
      <div className="flex flex-col gap-1">
        <SearchInput
          value={state.q}
          onChange={(q) => onChange({ q })}
          label={t('adminAudit.filters.search')}
          placeholder={t('adminAudit.filters.search')}
        />
        <p className="text-xs text-muted-foreground">{t('adminAudit.filters.searchHelp')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FilterSelect
          label={t('adminAudit.filters.action')}
          value={state.action === '' ? ALL : state.action}
          onValueChange={(value) => onChange({ action: value === ALL ? '' : value })}
          options={actionOptions}
        />
        <FilterSelect
          label={t('adminAudit.filters.entityType')}
          value={state.entityType}
          onValueChange={(value) => onChange({ entityType: value as EntityType | 'all' })}
          options={entityOptions}
        />
        <FilterSelect
          label={t('adminAudit.filters.chapter')}
          value={state.chapter}
          onValueChange={(chapter) => onChange({ chapter })}
          options={chapterOptions}
        />
        <div className="grid grid-cols-2 gap-3">
          <DateField
            label={t('adminAudit.filters.from')}
            value={state.from}
            invalid={rangeInvalid}
            describedBy={rangeInvalid ? 'audit-range-error' : undefined}
            onChange={(from) => onChange({ from })}
          />
          <DateField
            label={t('adminAudit.filters.to')}
            value={state.to}
            invalid={rangeInvalid}
            describedBy={rangeInvalid ? 'audit-range-error' : undefined}
            onChange={(to) => onChange({ to })}
          />
        </div>
      </div>
      {rangeInvalid ? (
        <p id="audit-range-error" role="alert" className="text-sm text-destructive">
          {t('adminAudit.filters.rangeError')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {state.actor ? (
          <span className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-0.5 pl-3 text-sm">
            {t('adminAudit.filters.actorChip', { name: actor })}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onChange({ actor: null })}
              aria-label={t('adminAudit.filters.clearActor', { name: actor })}
            >
              <span aria-hidden="true">×</span>
            </Button>
          </span>
        ) : null}
        {hasActiveAuditFilters(state) ? (
          <Button variant="outline" size="sm" onClick={onClear}>
            {t('common.actions.clearFilters')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function DateField({
  label,
  value,
  invalid,
  describedBy,
  onChange,
}: {
  label: string;
  value: string;
  invalid: boolean;
  describedBy: string | undefined;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        type="date"
        value={value}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
