import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { Label } from '@/components/ui/label';
import { useMyDues } from '@/data/hooks';
import type { ID } from '@/domain';
import { useLocalized } from '@/i18n/public';

function ChildOption({ id }: { id: ID }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const dues = useMyDues(id);
  return (
    <option value={id}>
      {dues.data ? text(dues.data.subject.displayName) : t('duesPage.child.loading')}
    </option>
  );
}

/** A parent with more than one linked child picks whose dues to see (a labelled native select). */
export function ChildSelect({
  childIds,
  value,
  onChange,
}: {
  childIds: ID[];
  value: ID;
  onChange: (id: ID) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (childIds.length < 2) return null;
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{t('duesPage.child.label')}</Label>
      <select
        id={id}
        className="h-11 w-full max-w-sm rounded-md border border-input bg-card px-3 text-base focus-ring"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {childIds.map((childId) => (
          <ChildOption key={childId} id={childId} />
        ))}
      </select>
    </div>
  );
}
