import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useSearchParams } from 'react-router';

import { permissionSet, useSubject } from '@/auth';
import { ErrorState, FormSkeleton, InfoNotice, PageHeader, PageStack } from '@/components/common';
import { useCurrentMember, useMyOnboarding, useMyPerson, useSetClaimStep } from '@/data/hooks';
import { ParentConsentStep } from '@/features/minors/components/ParentConsentStep';
import { paths } from '@/lib/routes';

import { ConfirmBirthDate } from '../components/ConfirmBirthDate';
import { ConfirmData } from '../components/ConfirmData';
import { EnrichmentStep } from '../components/EnrichmentStep';
import { MissingFields } from '../components/MissingFields';
import { PhotoStep } from '../components/PhotoStep';
import { PickChapter } from '../components/PickChapter';
import { StepProgress } from '../components/StepProgress';
import { EXTRA_WELCOME_STEPS } from '../extraSteps';
import {
  CONFIRM_SUBSTEPS,
  nextStep,
  resumeStep,
  storedStepOf,
  welcomeStepsFor,
  type WelcomeStepId,
} from '../welcomeSteps';

/**
 * `/welcome`: the first sign-in wizard. Confirm the data on file, fill in what is missing, an
 * optional photo, the enrichment questions, then the existing questionnaire. A member with a person
 * record resumes at the step stored with `claims.setStep`; one without (self-signup, a parent) keeps
 * the step in `?step=`. Focus moves to the step heading on every step change.
 */
export default function WelcomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const subject = useSubject();
  const person = useMyPerson();
  const member = useCurrentMember();
  const onboarding = useMyOnboarding();
  const setStep = useSetClaimStep();
  const headingRef = useRef<HTMLHeadingElement>(null);
  // A date of birth that made the member a minor: the account now waits for an administrator.
  const [waiting, setWaiting] = useState(false);
  const shownBefore = useRef<string | null>(null);

  const record = person.data ?? null;
  const currentMember = member.data;
  const extras = useMemo(() => {
    if (!currentMember || !subject) return [];
    const permissions = [...permissionSet(subject)];
    return EXTRA_WELCOME_STEPS.filter((extra) =>
      extra.applies({ member: currentMember, permissions }),
    );
  }, [currentMember, subject]);

  const steps = useMemo(
    () =>
      welcomeStepsFor({
        hasPerson: record !== null,
        isParent: currentMember?.memberType === 'parent',
        missingFields: record?.missingFields ?? [],
        confirmFields: record?.confirmFields ?? [],
        extras: extras.map(({ id, after }) => ({ id, after })),
      }),
    [record, currentMember?.memberType, extras],
  );

  const asked = params.get('step');
  const parentConsent = asked === 'parent-consent';
  const current: WelcomeStepId = record
    ? record.step === 'confirm' &&
      CONFIRM_SUBSTEPS.includes(asked as WelcomeStepId) &&
      steps.includes(asked as WelcomeStepId)
      ? (asked as WelcomeStepId)
      : resumeStep(record.step, steps)
    : (steps.find((step) => step === asked) ?? steps[0] ?? 'questionnaire');
  const shown: WelcomeStepId | 'parent-consent' | 'waiting' = waiting
    ? 'waiting'
    : parentConsent
      ? 'parent-consent'
      : current;

  // Focus follows the step: the heading of the new step, never the first render.
  useEffect(() => {
    if (person.isPending || member.isPending) return;
    if (shownBefore.current !== null && shownBefore.current !== shown) headingRef.current?.focus();
    shownBefore.current = shown;
  }, [shown, person.isPending, member.isPending]);

  if (person.isPending || member.isPending) {
    return (
      <PageStack>
        <PageHeader title={t('welcome.title')} />
        <FormSkeleton />
      </PageStack>
    );
  }
  if (!waiting && (person.isError || member.isError)) {
    return (
      <ErrorState
        error={person.error ?? member.error}
        onRetry={() => {
          void person.refetch();
          void member.refetch();
        }}
      />
    );
  }

  if (current === 'questionnaire') {
    // The wizard is over: the questionnaire when it is still to do, the home page otherwise.
    if (onboarding.isPending) return <FormSkeleton />;
    const done = onboarding.data && onboarding.data.state !== 'not_started';
    return <Navigate to={done ? paths.home() : paths.onboarding()} replace />;
  }

  const go = async (from: WelcomeStepId) => {
    const next = nextStep(steps, from);
    if (record) {
      if (CONFIRM_SUBSTEPS.includes(next)) {
        setParams({ step: next }, { replace: true });
        return;
      }
      await setStep.mutateAsync(storedStepOf(next));
      setParams({}, { replace: true });
    } else if (next === 'questionnaire') {
      void navigate(paths.onboarding(), { replace: true });
    } else {
      setParams({ step: next }, { replace: true });
    }
  };
  const extra = extras.find((candidate) => candidate.id === shown);
  const pendingMinor = record?.claimState === 'minor_waiting' || record?.isMinor === true;

  let body: ReactNode = null;
  if (shown === 'waiting') {
    body = <p className="text-muted-foreground">{t('welcome.waiting.body')}</p>;
  } else if (shown === 'parent-consent') {
    body = <ParentConsentStep />;
  } else if (shown === 'confirm' && record) {
    body = <ConfirmData record={record} onDone={() => void go('confirm')} />;
  } else if (shown === 'missing' && record) {
    body = (
      <MissingFields
        record={record}
        onDone={(updated) => {
          if (updated.isMinor && updated.claimState !== 'claimed') setWaiting(true);
          else void go('missing');
        }}
      />
    );
  } else if (shown === 'birthcheck' && record) {
    body = <ConfirmBirthDate record={record} onDone={() => void go('birthcheck')} />;
  } else if (shown === 'chapter' && record?.confirmFields.includes('chapter')) {
    body = <PickChapter onDone={() => void go('chapter')} />;
  } else if (shown === 'photo') {
    body = <PhotoStep onDone={() => void go('photo')} onLater={() => void go('photo')} />;
  } else if (shown === 'enrichment') {
    body = (
      <EnrichmentStep onDone={() => void go('enrichment')} onLater={() => void go('enrichment')} />
    );
  } else if (extra) {
    const Extra = extra.Component;
    body = <Extra onDone={() => void go(extra.id)} onLater={() => void go(extra.id)} />;
  }

  return (
    <PageStack>
      <PageHeader title={t('welcome.title')} description={t('welcome.description')} />
      {pendingMinor && !waiting ? <InfoNotice>{t('welcome.minorNotice')}</InfoNotice> : null}
      {parentConsent || waiting ? null : <StepProgress steps={steps} current={current} />}
      <section
        aria-labelledby="welcome-step-heading"
        className="flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 text-card-foreground sm:p-5"
      >
        <h2
          id="welcome-step-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          {t(`welcome.steps.${shown}.title`)}
        </h2>
        {body}
      </section>
    </PageStack>
  );
}
