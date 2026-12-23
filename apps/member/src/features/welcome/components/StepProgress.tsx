import { useTranslation } from 'react-i18next';

import { WorkflowStepper } from '@/components/common/WorkflowStepper';

import type { WelcomeStepId } from '../welcomeSteps';

/** Where the member is in the wizard: an ordered list, the current step marked. */
export function StepProgress({
  steps,
  current,
}: {
  steps: readonly WelcomeStepId[];
  current: WelcomeStepId;
}) {
  const { t } = useTranslation();
  return (
    <WorkflowStepper
      label={t('welcome.progress.label')}
      current={current}
      steps={steps.map((id) => ({ id, label: t(`welcome.steps.${id}.short`) }))}
    />
  );
}
