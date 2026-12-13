import { useTranslation } from 'react-i18next';

import { StatusBadge } from '@/components/common/Badges';
import { WorkflowStepper } from '@/components/common/WorkflowStepper';
import type { EventStatus } from '@/domain';

const STEPS = ['draft', 'published'] as const;

/** The status badge and the workflow steps (draft, published). A cancelled event ends the flow. */
export function EventStatusBar({ status, isNew }: { status: EventStatus; isNew: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      {isNew ? null : <StatusBadge kind="event" status={status} className="self-start" />}
      <WorkflowStepper
        label={t('eventEditor.workflowLabel')}
        current={status === 'cancelled' ? 'published' : status}
        steps={STEPS.map((step) => ({ id: step, label: t(`eventEditor.steps.${step}`) }))}
      />
    </div>
  );
}
