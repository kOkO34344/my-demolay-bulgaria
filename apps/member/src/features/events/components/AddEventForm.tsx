import { InfoIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';

import { InfoNotice } from '@/components/common/InfoNotice';
import { Button } from '@/components/ui/button';
import { useAddEvent, useUpdateEvent } from '@/data/hooks';
import type { EventView, ID } from '@/domain';
import { paths } from '@/lib/routes';

import { emptyAddForm, toAddInput } from '../eventAddForm';
import { eventToForm } from '../eventForm';
import { CancelEventDialog } from './CancelEventDialog';
import { MemberEventForm } from './MemberEventForm';

/**
 * Adds an event to the member's own chapter calendar, or (with `event`) edits one the member added. The chapter is fixed
 * and shown, never chosen: no scope, image or capacity. A saved event shows at once; the officers are told by the
 * database, and the person is told who they are.
 */
export function AddEventForm({
  chapterId,
  chapterName,
  event = null,
}: {
  chapterId: ID;
  chapterName: string;
  event?: EventView | null;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const add = useAddEvent();
  const update = useUpdateEvent();

  const save = async (values: Parameters<typeof toAddInput>[0]) => {
    const input = toAddInput(values, chapterId);
    if (event) {
      const saved = await update.mutateAsync({ eventId: event.id, input });
      toast.success(t('eventsOpen.add.toasts.saved'));
      void navigate(paths.eventDetail(saved.id));
      return;
    }
    const saved = await add.mutateAsync(input);
    toast.success(t('eventsOpen.add.toasts.added'));
    void navigate(paths.eventDetail(saved.id));
  };

  return (
    <MemberEventForm
      defaultValues={event ? eventToForm(event) : emptyAddForm(chapterId)}
      checkWindow={!event}
      submitLabel={event ? t('eventsOpen.add.saveChanges') : t('eventsOpen.add.save')}
      onSubmit={save}
      intro={
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            <span className="font-medium">{t('eventsOpen.chapterLine')}: </span>
            {chapterName}
          </p>
          <InfoNotice tone="info" icon={InfoIcon}>
            <p>{t('eventsOpen.add.who')}</p>
            {event ? null : <p>{t('eventsOpen.add.told')}</p>}
          </InfoNotice>
        </div>
      }
      footer={
        event && event.status === 'published' ? (
          <CancelEventDialog
            eventId={event.id}
            onCancelled={() => {
              toast.success(t('eventsOpen.add.toasts.cancelled'));
              void navigate(paths.eventDetail(event.id));
            }}
            trigger={
              <Button type="button" variant="outline">
                {t('eventsOpen.add.cancelEvent')}
              </Button>
            }
          />
        ) : null
      }
    />
  );
}
