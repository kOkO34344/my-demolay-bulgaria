import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCan } from '@/auth';
import { FilterSelect, InfoNotice, ResponsiveDialog } from '@/components/common';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { ValidationError, errorMessageKey } from '@/data/errors';
import {
  useChapters,
  useIgnoreSyncException,
  usePositionMappings,
  useResolveSyncException,
} from '@/data/hooks';
import type { SyncException, SyncResolutionAction } from '@/domain';
import { ignoreSyncExceptionSchema, resolveSyncExceptionSchema } from '@/domain/schemas';
import { allowedResolutionActions, DATA_CHANGING_RESOLUTIONS } from '@/domain/rules/registry';
import { labelKeys, useLocalized } from '@/i18n/public';

export interface ExceptionDialogProps {
  exception: SyncException | null;
  mode: 'resolve' | 'ignore';
  onClose: () => void;
}

const NOTE_MAX = 1000;
const CODE_TOKEN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;

/** Resolve or ignore one exception: a decision, a required note, and (for two actions) a chooser. */
export function ExceptionDialog({ exception, mode, onClose }: ExceptionDialogProps) {
  const { t } = useTranslation();
  const { text, lang } = useLocalized();
  const canMap = useCan('system.manage');
  const resolve = useResolveSyncException();
  const ignore = useIgnoreSyncException();
  const mappings = usePositionMappings({ enabled: !!exception && mode === 'resolve' });
  const chapters = useChapters({ enabled: !!exception && mode === 'resolve' });

  const actions = useMemo(
    () =>
      exception
        ? allowedResolutionActions(exception.kind).filter((a) => canMap || a !== 'map_position')
        : [],
    [exception, canMap],
  );
  const [action, setAction] = useState<SyncResolutionAction | ''>('');
  const [note, setNote] = useState('');
  const [mappingId, setMappingId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [error, setError] = useState<{ key: string; params: Record<string, unknown> } | null>(null);
  const [fieldKeys, setFieldKeys] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const positionCode = exception ? (CODE_TOKEN.exec(exception.details.en)?.[0] ?? null) : null;
  const mappingOptions = (mappings.data ?? [])
    .filter((m) => m.active && (!positionCode || m.positionCode === positionCode))
    .map((m) => ({ value: m.id, label: `${m.positionCode} · ${text(m.positionTitle)}` }));
  const chapterOptions = (chapters.data ?? []).map((c) => ({ value: c.id, label: text(c.name) }));

  const changesData = action !== '' && DATA_CHANGING_RESOLUTIONS.includes(action);

  const submit = async () => {
    if (!exception) return;
    setError(null);
    setFieldKeys({});
    const parsed =
      mode === 'ignore'
        ? ignoreSyncExceptionSchema.safeParse({ note })
        : resolveSyncExceptionSchema.safeParse({
            action,
            note,
            mappingId: mappingId || null,
            chapterId: chapterId || null,
          });
    if (!parsed.success) {
      const keys: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? 'note');
        keys[field] ??= field === 'note' ? 'validation.required' : 'validation.selectOption';
      }
      setFieldKeys(keys);
      return;
    }
    setPending(true);
    try {
      if (mode === 'ignore') await ignore.mutateAsync({ id: exception.id, note });
      else
        await resolve.mutateAsync({
          id: exception.id,
          input: {
            action: action as SyncResolutionAction,
            note,
            mappingId: mappingId || null,
            chapterId: chapterId || null,
          },
        });
      onClose();
    } catch (failure) {
      if (failure instanceof ValidationError && Object.keys(failure.fieldErrors).length > 0) {
        setFieldKeys(failure.fieldErrors);
      } else {
        setError(errorMessageKey(failure));
      }
    } finally {
      setPending(false);
    }
  };

  const fieldError = (field: string) =>
    fieldKeys[field] ? (
      <p role="alert" className="text-sm text-destructive">
        {t(fieldKeys[field])}
      </p>
    ) : null;

  return (
    <ResponsiveDialog
      open={exception !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t(
        mode === 'resolve'
          ? 'registryImport.dialog.resolveTitle'
          : 'registryImport.dialog.ignoreTitle',
      )}
      description={
        exception
          ? `${t(labelKeys.syncExceptionKind(exception.kind))} · ${exception.externalRef}`
          : undefined
      }
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={pending}>
            {t(mode === 'resolve' ? 'common.actions.resolve' : 'common.actions.ignore')}
          </Button>
        </>
      }
    >
      {exception ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm" lang={lang}>
            {text(exception.details)}
          </p>

          {mode === 'resolve' ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">{t('registryImport.dialog.action')}</legend>
              <RadioGroup
                value={action}
                onValueChange={(value) => setAction(value as SyncResolutionAction)}
                aria-label={t('registryImport.dialog.action')}
              >
                {actions.map((candidate) => (
                  <div key={candidate} className="flex items-center gap-2">
                    <RadioGroupItem value={candidate} id={`exc-action-${candidate}`} />
                    <Label htmlFor={`exc-action-${candidate}`}>
                      {t(labelKeys.syncResolutionAction(candidate))}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
              {fieldError('action')}
              {!canMap && allowedResolutionActions(exception.kind).includes('map_position') ? (
                <p className="text-sm text-muted-foreground">
                  {t('registryImport.dialog.mapNeedsAdmin')}
                </p>
              ) : null}
            </fieldset>
          ) : null}

          {action === 'map_position' && mode === 'resolve' ? (
            <div className="flex flex-col gap-1">
              <FilterSelect
                label={t('registryImport.dialog.mapping')}
                value={mappingId}
                onValueChange={setMappingId}
                options={mappingOptions}
              />
              {fieldError('mappingId')}
            </div>
          ) : null}
          {action === 'assign_chapter' && mode === 'resolve' ? (
            <div className="flex flex-col gap-1">
              <FilterSelect
                label={t('registryImport.dialog.chapter')}
                value={chapterId}
                onValueChange={setChapterId}
                options={chapterOptions}
              />
              {fieldError('chapterId')}
              <p className="text-sm text-muted-foreground">
                {t('registryImport.dialog.chapterNote')}
              </p>
            </div>
          ) : null}

          {mode === 'ignore' || (action !== '' && !changesData) ? (
            <InfoNotice tone="neutral">{t('registryImport.dialog.onlyRecords')}</InfoNotice>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="exc-note">{t('registryImport.dialog.note')}</Label>
            <Textarea
              id="exc-note"
              value={note}
              maxLength={NOTE_MAX}
              rows={3}
              onChange={(event) => setNote(event.target.value)}
              aria-describedby="exc-note-help"
            />
            <p id="exc-note-help" className="text-sm text-muted-foreground">
              {t('registryImport.dialog.noteHelp', { max: NOTE_MAX })}
            </p>
            {fieldError('note')}
          </div>

          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{t(error.key, error.params)}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      ) : null}
    </ResponsiveDialog>
  );
}
