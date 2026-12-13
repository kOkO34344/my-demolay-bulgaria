import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { FormErrorAlert } from '@/components/common/FormFields';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { errorMessageKey } from '@/data/errors';
import { useAddEventNote } from '@/data/hooks';
import { LIMITS } from '@/domain/schemas/common';
import { useId } from 'react';

/** An organizer note (up to 2000 characters), visible to organizers and officers only. */
export function AddNoteForm({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = useAddEventNote();

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const text = body.trim();
        if (!text) {
          setError(t('validation.required'));
          return;
        }
        setError(null);
        add.mutate(
          { eventId, body: text },
          {
            onSuccess: () => {
              setBody('');
              toast.success(t('eventEditor.notes.added'));
            },
            onError: (caught) => {
              const { key, params } = errorMessageKey(caught);
              setError(t(key, params));
            },
          },
        );
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>{t('eventEditor.notes.label')}</Label>
        <Textarea
          id={id}
          rows={3}
          value={body}
          maxLength={LIMITS.messageBody}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setBody(event.target.value)}
          disabled={add.isPending}
        />
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {t('eventEditor.notes.hint')}
        </p>
      </div>
      <FormErrorAlert message={error} />
      <Button type="submit" variant="outline" className="self-start" disabled={add.isPending}>
        {add.isPending ? <Spinner aria-hidden="true" /> : null}
        {t('eventEditor.notes.add')}
      </Button>
    </form>
  );
}
