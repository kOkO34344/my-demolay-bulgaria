import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RoleBadge } from '@/components/common/Badges';
import { useChapterName } from '@/components/common/useChapterName';
import { UserAvatar } from '@/components/common/UserAvatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMembers } from '@/data/hooks';
import type { ID, MemberSummary, MemberType } from '@/domain';
import { useLocalized } from '@/i18n/public';
import { cn } from '@/lib/utils';

/** How many matches the list shows at most. */
const MAX_RESULTS = 10;

export interface MemberPickerProps {
  /** Translated label of the field. */
  label: string;
  /** The chosen member, or null. */
  value: MemberSummary | null;
  onChange: (member: MemberSummary | null) => void;
  /** Members that cannot be chosen (the target, the signed-in administrator). */
  excludeIds?: readonly ID[];
  /** Only these member types are listed (default: every type except parents). */
  memberTypes?: readonly MemberType[];
  /** A translated hint under the field. */
  hint?: string;
  /** A translated error message. */
  error?: string;
  className?: string;
}

/**
 * Finds an active member by name. Shows the name, the chapter and the current roles, never an email
 * or a username. Parents are never listed. Reads the staff roster, so it is mounted only for
 * holders of `role.assign`.
 */
export function MemberPicker({
  label,
  value,
  onChange,
  excludeIds = [],
  memberTypes,
  hint,
  error,
  className,
}: MemberPickerProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const [search, setSearch] = useState('');
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const listId = useId();
  const changeRef = useRef<HTMLButtonElement>(null);
  const [chosenAt, setChosenAt] = useState(0);

  const members = useMembers({ search: search.trim(), status: 'active', pageSize: 100 });
  const results = useMemo(
    () =>
      (members.data?.items ?? [])
        .filter((m) => m.memberType !== 'parent')
        .filter((m) => !memberTypes || memberTypes.includes(m.memberType))
        .filter((m) => !excludeIds.includes(m.userId))
        .slice(0, MAX_RESULTS),
    [members.data, memberTypes, excludeIds],
  );

  // After a choice, focus moves to "Change" so keyboard users stay in the form.
  useEffect(() => {
    if (chosenAt > 0) changeRef.current?.focus();
  }, [chosenAt]);

  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');

  if (value) {
    return (
      <div className={cn('flex flex-col gap-1.5', className)}>
        <span className="text-sm leading-none font-medium">{label}</span>
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-card px-3 py-2">
          <UserAvatar name={value.displayName} size="sm" />
          <div className="flex min-w-0 flex-1 flex-col text-sm">
            <span className="font-medium">{text(value.displayName)}</span>
            <span className="text-muted-foreground">{chapterName(value.chapterId) ?? ''}</span>
            {value.roles.length > 0 ? (
              <span className="mt-1 flex flex-wrap gap-1">
                {value.roles.map((r, index) => (
                  <RoleBadge
                    key={`${r.role}-${index}`}
                    role={r.role}
                    className="h-auto whitespace-normal"
                  />
                ))}
              </span>
            ) : null}
          </div>
          <Button
            ref={changeRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange(null)}
            aria-label={t('accessRoles.picker.change', { name: text(value.displayName) })}
          >
            {t('accessRoles.picker.changeShort')}
          </Button>
        </div>
        {error ? (
          <p id={errorId} className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        id={inputId}
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('accessRoles.picker.placeholder')}
        autoComplete="off"
        aria-describedby={describedBy || undefined}
        aria-invalid={error ? true : undefined}
        aria-controls={listId}
      />
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <p role="status" aria-live="polite" className="sr-only">
        {members.data ? t('accessRoles.picker.count', { count: results.length }) : ''}
      </p>
      <ul
        id={listId}
        aria-label={t('accessRoles.picker.resultsFor', { field: label })}
        className="flex max-h-56 flex-col divide-y overflow-y-auto rounded-md border bg-card"
      >
        {results.map((member) => (
          <li key={member.userId}>
            <button
              type="button"
              onClick={() => {
                onChange(member);
                setChosenAt((n) => n + 1);
              }}
              className="flex min-h-11 w-full flex-col items-start gap-0.5 px-3 py-2 text-start text-sm focus-ring-inset hover:bg-muted/60"
            >
              <span className="font-medium">{text(member.displayName)}</span>
              <span className="text-muted-foreground">
                {chapterName(member.chapterId) ?? ''}
                {member.roles.length > 0
                  ? ` · ${member.roles.map((r) => t(`roles.${r.role}.name`)).join(', ')}`
                  : ''}
              </span>
            </button>
          </li>
        ))}
        {results.length === 0 && members.data ? (
          <li className="px-3 py-2 text-sm text-muted-foreground">
            {t('accessRoles.picker.none')}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
