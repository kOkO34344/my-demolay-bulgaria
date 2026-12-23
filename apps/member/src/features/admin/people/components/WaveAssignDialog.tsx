import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { FormErrorAlert } from '@/components/common/FormFields';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useSetPersonWave } from '@/data/hooks';
import type { ID } from '@/domain';
import { WAVE_ASSIGN_MAX } from '@/domain/rules/waves';
import { WAVE_NUMBERS, type WaveNumber } from '@/domain/types/people';

import { focusedElement } from './focusedElement';

export interface WaveAssignDialogProps {
  /** The people to assign (one or many selected rows). Mount the dialog only while it is open. */
  ids: ID[];
  onClose: () => void;
  /** Called after a successful assignment. */
  onDone?: () => void;
}

/** Assign (or clear) the rollout wave of up to 200 people (`person.manage`). */
export function WaveAssignDialog({ ids, onClose, onDone }: WaveAssignDialogProps) {
  const { t } = useTranslation();
  const [opener] = useState(focusedElement);
  const [choice, setChoice] = useState<`${WaveNumber}` | 'none'>('1');
  const [error, setError] = useState<string | null>(null);
  const setWave = useSetPersonWave();
  const tooMany = ids.length > WAVE_ASSIGN_MAX;

  const submit = () => {
    setError(null);
    setWave.mutate(
      { ids, wave: choice === 'none' ? null : (Number(choice) as WaveNumber) },
      {
        onSuccess: ({ changed }) => {
          toast.success(t('adminPeople.assignWave.done', { count: changed }));
          onDone?.();
          onClose();
        },
        onError: (caught) => {
          const { key, params } = errorMessageKey(caught);
          setError(t(key, params));
        },
      },
    );
  };

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('adminPeople.assignWave.title')}
      description={t('adminPeople.assignWave.description', { count: ids.length })}
      returnFocusTo={opener}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="button" onClick={submit} disabled={setWave.isPending || tooMany}>
            {setWave.isPending ? <Spinner aria-hidden="true" /> : null}
            {t('adminPeople.assignWave.submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormErrorAlert
          message={tooMany ? t('adminPeople.assignWave.tooMany', { max: WAVE_ASSIGN_MAX }) : error}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('adminPeople.assignWave.choose')}</legend>
          {[...WAVE_NUMBERS.map((w) => `${w}` as const), 'none' as const].map((value) => (
            <label
              key={value}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-accent"
            >
              <input
                type="radio"
                name="wave-choice"
                value={value}
                checked={choice === value}
                onChange={() => setChoice(value)}
                className="size-4"
              />
              {value === 'none'
                ? t('adminPeople.assignWave.clear')
                : t('adminPeople.waveNumber', { wave: value })}
            </label>
          ))}
        </fieldset>
      </div>
    </ResponsiveDialog>
  );
}
