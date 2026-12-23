import { useId, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { InfoNotice } from '@/components/common/InfoNotice';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { useChapterName } from '@/components/common/useChapterName';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useLinkParent, useMembers } from '@/data/hooks';
import type { ID } from '@/domain';
import { useLocalized } from '@/i18n/public';

import { mergeCandidates, type ParentCandidate } from '../minorReview';

export interface LinkParentDialogProps {
  childId: ID;
  /** Parents already known from the review list (pending or active). */
  candidates: ParentCandidate[];
  /** The parent the child already has, if any. */
  excludeId?: ID | null;
  onClose: () => void;
  onLinked: () => void;
  openerRef?: RefObject<HTMLElement | null>;
}

/** A sibling shares a parent: link an existing parent account to this child. Nothing is sent. */
export function LinkParentDialog({
  childId,
  candidates: known,
  excludeId = null,
  onClose,
  onLinked,
  openerRef,
}: LinkParentDialogProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const link = useLinkParent();
  // The usual sibling case is a parent already approved with an earlier child: the roster of
  // parent accounts adds them. A reviewer who cannot read the roster still has the list's parents.
  const roster = useMembers({ memberType: 'parent', status: 'active', pageSize: 100 });
  const candidates = mergeCandidates(known, roster.data?.items ?? [], excludeId);
  const [parentId, setParentId] = useState<ID | null>(null);
  const [error, setError] = useState<unknown>(null);
  const legendId = useId();

  const submit = async () => {
    if (!parentId) return;
    setError(null);
    try {
      await link.mutateAsync({ parentId, childId });
      toast.success(t('minors.link.done'));
      onLinked();
    } catch (caught) {
      setError(caught);
    }
  };
  const failure = error ? errorMessageKey(error) : null;

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      openerRef={openerRef}
      title={t('minors.link.title')}
      description={t('minors.link.description')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('minors.link.cancel')}
          </Button>
          <Button
            type="button"
            disabled={!parentId || link.isPending}
            onClick={() => void submit()}
          >
            {link.isPending ? <Spinner aria-hidden="true" /> : null}
            {t('minors.link.action')}
          </Button>
        </>
      }
    >
      {candidates.length === 0 ? (
        <InfoNotice>{t('minors.link.none')}</InfoNotice>
      ) : (
        <div className="flex flex-col gap-3">
          <p id={legendId} className="text-sm font-medium">
            {t('minors.link.choose')}
          </p>
          <RadioGroup
            aria-labelledby={legendId}
            value={parentId ?? ''}
            onValueChange={(value) => setParentId(value)}
          >
            {candidates.map((candidate) => {
              const id = `${legendId}-${candidate.id}`;
              return (
                <div key={candidate.id} className="flex min-h-11 items-center gap-3">
                  <RadioGroupItem value={candidate.id} id={id} />
                  <Label htmlFor={id} className="min-h-11 flex-1 items-center">
                    {t('minors.link.parentOption', {
                      name: text(candidate.name),
                      chapter: chapterName(candidate.chapterId),
                    })}
                  </Label>
                </div>
              );
            })}
          </RadioGroup>
        </div>
      )}
      {failure ? (
        <Alert variant="destructive" role="alert" className="mt-3">
          <AlertDescription>{t(failure.key, failure.params)}</AlertDescription>
        </Alert>
      ) : null}
    </ResponsiveDialog>
  );
}
