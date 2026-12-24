import { BanIcon, ClipboardCheckIcon, PencilIcon, UploadIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';

import { usePolicy } from '@/auth';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { ConflictError, isValidationError } from '@/data/errors';
import { usePublishEvent } from '@/data/hooks';
import type { EventView } from '@/domain';
import { paths } from '@/lib/routes';

import { CancelEventDialog } from './CancelEventDialog';

/**
 * Management actions of an event, shown on the detail page: Edit, Publish (drafts), Cancel event
 * (published) and the Attendance sheet. Each one appears only when the policy allows it.
 */
export function EventActionsBar({ event }: { event: EventView }) {
  const { t } = useTranslation();
  const policy = usePolicy();
  const publish = usePublishEvent();

  // Managers, and the creator of a member-added event (M2i).
  const canEdit = policy.canEditEvent(event) && policy.canAccessRoute('eventEdit');
  const canPublish = policy.canPublishEvent(event);
  const canCancel = policy.canCancelOwnOrAnyEvent(event);
  const canAttendance = event.status === 'published' && policy.canViewAttendance(event);
  if (!canEdit && !canPublish && !canCancel && !canAttendance) return null;

  return (
    <div role="group" aria-label={t('eventEditor.actions.label')} className="flex flex-wrap gap-2">
      {canEdit ? (
        <Button asChild variant="outline">
          <Link to={paths.eventEdit(event.id)}>
            <PencilIcon aria-hidden="true" />
            {t('common.actions.edit')}
          </Link>
        </Button>
      ) : null}
      {canPublish ? (
        <ConfirmDialog
          trigger={
            <Button type="button">
              <UploadIcon aria-hidden="true" />
              {t('common.actions.publish')}
            </Button>
          }
          title={t('eventEditor.publishDialog.title')}
          description={t('eventEditor.publishDialog.description')}
          confirmLabel={t('common.actions.publish')}
          onConfirm={async () => {
            try {
              await publish.mutateAsync(event.id);
            } catch (caught) {
              // An incomplete draft is not ready: say so instead of listing field errors here.
              if (isValidationError(caught)) throw new ConflictError('eventsDb.errors.notReady');
              throw caught;
            }
            toast.success(t('eventEditor.toasts.published'));
          }}
        />
      ) : null}
      {canCancel ? (
        <CancelEventDialog
          eventId={event.id}
          onCancelled={() => toast.success(t('eventEditor.toasts.cancelled'))}
          trigger={
            <Button type="button" variant="outline">
              <BanIcon aria-hidden="true" />
              {t('eventEditor.actions.cancelEvent')}
            </Button>
          }
        />
      ) : null}
      {canAttendance ? (
        <Button asChild variant="outline">
          <Link to={paths.eventAttendance(event.id)}>
            <ClipboardCheckIcon aria-hidden="true" />
            {t('eventEditor.actions.attendance')}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
