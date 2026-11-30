import { useContext, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';

/**
 * Warns before unsaved changes are lost: the browser's own prompt when the tab is closed or
 * reloaded, and a confirmation dialog for in-app navigation (data routers only; useBlocker needs
 * one, so plain routers, as in some tests, get the browser prompt alone).
 */
export function UnsavedChangesGuard({ when }: { when: boolean }) {
  const dataRouter = useContext(UNSAFE_DataRouterContext);

  useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [when]);

  return dataRouter ? <NavigationBlocker when={when} /> : null;
}

function NavigationBlocker({ when }: { when: boolean }) {
  const { t } = useTranslation();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      when && currentLocation.pathname !== nextLocation.pathname,
  );
  // The dialog closes after "Leave" too; only "Keep editing" (or Escape) cancels the navigation.
  // After "Leave" the page unmounts, so the flag never needs resetting.
  const leaving = useRef(false);
  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      onOpenChange={(open) => {
        if (!open && !leaving.current && blocker.state === 'blocked') blocker.reset();
      }}
      title={t('content.editor.unsaved.title')}
      description={t('content.editor.unsaved.description')}
      confirmLabel={t('content.editor.unsaved.leave')}
      cancelLabel={t('content.editor.unsaved.stay')}
      variant="destructive"
      onConfirm={() => {
        if (blocker.state !== 'blocked') return;
        leaving.current = true;
        blocker.proceed();
      }}
    />
  );
}
