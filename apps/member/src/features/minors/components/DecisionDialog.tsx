import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { useChapterName } from '@/components/common/useChapterName';
import { Button } from '@/components/ui/button';
import { ValidationError } from '@/data/errors';
import { useDecideMinor } from '@/data/hooks';
import { MIN_REASON_LENGTH } from '@/domain/schemas';
import type { MinorReviewItem } from '@/domain/types/people';
import { useLocalized } from '@/i18n/public';

import { canApprove } from '../minorReview';
import { MinorStatusBadge } from './MinorStatusBadge';

function Side({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-md border bg-muted/30 p-3">
      <h3 className="font-sans text-sm font-bold">{title}</h3>
      <dl className="flex flex-col gap-1.5 text-sm">{children}</dl>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium break-words">{children}</dd>
    </div>
  );
}

export interface DecisionDialogProps {
  item: MinorReviewItem;
  onClose: () => void;
  /** Called after an approval or rejection went through. */
  onDecided: () => void;
  openerRef?: RefObject<HTMLElement | null>;
}

/**
 * Both accounts side by side (stacked on phones). Approve is on only when the status is `ready`;
 * Reject needs a reason. Each decision asks first and says what happens to both accounts. The
 * toasts and the errors carry no names.
 */
export function DecisionDialog({ item, onClose, onDecided, openerRef }: DecisionDialogProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const decide = useDecideMinor();
  const ready = canApprove(item.status);
  // A phone shows this as a sheet that also hears Escape while a confirmation is open on top of
  // it. The sheet stays while a confirmation is open or has only just closed.
  const [confirming, setConfirming] = useState<'approve' | 'reject' | null>(null);
  const confirmClosedAt = useRef(0);
  // The sheet of a phone swallows Escape before the confirmation hears it: close the confirmation
  // here, first, and only it.
  useEffect(() => {
    if (confirming === null || decide.isPending) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      confirmClosedAt.current = Date.now();
      setConfirming(null);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [confirming, decide.isPending]);
  const onConfirmOpenChange = (kind: 'approve' | 'reject') => (open: boolean) => {
    if (!open) confirmClosedAt.current = Date.now();
    setConfirming(open ? kind : null);
  };

  const approve = () =>
    decide.mutateAsync({ childId: item.childId, decision: 'approve' }).then(() => {
      toast.success(t('minors.decision.approve.done'));
      onDecided();
    });

  const reject = ({ reason }: { reason: string }) => {
    if (reason.length < MIN_REASON_LENGTH) {
      return Promise.reject(new ValidationError({}, 'minors.decision.reject.reasonTooShort'));
    }
    return decide.mutateAsync({ childId: item.childId, decision: 'reject', reason }).then(() => {
      toast.success(t('minors.decision.reject.done'));
      onDecided();
    });
  };

  const consent = item.parentConsentGiven
    ? t('minors.decision.consentByParent')
    : item.status === 'waiting_consent'
      ? t('minors.decision.consentPending')
      : t('minors.decision.consentOwn');

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => {
        if (open || confirming !== null || Date.now() - confirmClosedAt.current < 400) return;
        onClose();
      }}
      openerRef={openerRef}
      size="lg"
      title={t('minors.decision.title')}
      description={t('minors.decision.description')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('minors.decision.close')}
          </Button>
          <ConfirmDialog
            open={confirming === 'reject'}
            onOpenChange={onConfirmOpenChange('reject')}
            trigger={
              <Button type="button" variant="outline">
                {t('minors.decision.reject.action')}
              </Button>
            }
            title={t('minors.decision.reject.title')}
            description={t('minors.decision.reject.description')}
            confirmLabel={t('minors.decision.reject.action')}
            variant="destructive"
            reason={{
              label: t('minors.decision.reject.reasonLabel'),
              description: t('minors.decision.reject.reasonHint'),
            }}
            onConfirm={reject}
          />
          <ConfirmDialog
            open={confirming === 'approve'}
            onOpenChange={onConfirmOpenChange('approve')}
            trigger={
              <Button type="button" disabled={!ready}>
                {t('minors.decision.approve.action')}
              </Button>
            }
            title={t('minors.decision.approve.title')}
            description={t('minors.decision.approve.description')}
            confirmLabel={t('minors.decision.approve.action')}
            onConfirm={approve}
          />
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <MinorStatusBadge status={item.status} />
          <p className="text-sm text-muted-foreground">{t(`minors.status.${item.status}`)}</p>
        </div>
        {!ready ? (
          <p className="text-sm text-muted-foreground">{t('minors.decision.approveBlocked')}</p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Side title={t('minors.decision.child')}>
            <Row label={t('minors.decision.name')}>{text(item.childName)}</Row>
            <Row label={t('minors.decision.chapter')}>{chapterName(item.childChapterId)}</Row>
            <Row label={t('minors.decision.age')}>
              {item.childAge === null
                ? t('minors.card.ageUnknown')
                : t('minors.card.age', { count: item.childAge })}
            </Row>
            <Row label={t('minors.decision.consent')}>{consent}</Row>
          </Side>
          <Side title={t('minors.decision.parent')}>
            {item.parentName && item.parentChapterId ? (
              <>
                <Row label={t('minors.decision.name')}>{text(item.parentName)}</Row>
                <Row label={t('minors.decision.chapter')}>{chapterName(item.parentChapterId)}</Row>
              </>
            ) : (
              <p className="text-muted-foreground">{t('minors.decision.noParent')}</p>
            )}
            {item.parentEmailDomain ? (
              <Row label={t('minors.decision.emailDomain')}>{item.parentEmailDomain}</Row>
            ) : null}
          </Side>
        </div>
      </div>
    </ResponsiveDialog>
  );
}
