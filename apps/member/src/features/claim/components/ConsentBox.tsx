import { useRef, useState, type ReactNode } from 'react';
import { type Control, type FieldValues, type Path } from 'react-hook-form';
import { Trans, useTranslation } from 'react-i18next';

import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import type { ConsentKind } from '@/domain';

/** The four documents the single consent box names. "Data protection" has no version of its own. */
export const CONSENT_DOCUMENTS = ['terms', 'privacy', 'dataProtection', 'photos'] as const;
export type ConsentDocument = (typeof CONSENT_DOCUMENTS)[number];

/** Which consent kind's version each document shows. */
const VERSION_KIND: Record<ConsentDocument, ConsentKind> = {
  terms: 'terms',
  privacy: 'privacy',
  dataProtection: 'privacy',
  photos: 'photo',
};

export interface ConsentBoxProps<TValues extends FieldValues> {
  control: Control<TValues>;
  /** The form field that holds the box (its error is shown and receives focus). */
  name: Path<TValues>;
  /** Called with the new state; the form copies it to `privacy`, `terms` and `photo`. */
  onCheckedChange: (checked: boolean) => void;
  /** Document versions by consent kind, from the sign-up options. */
  versions: Partial<Record<ConsentKind, string>> | undefined;
  /** Under 14: a parent confirms the consents, and nothing is stored from this box meanwhile. */
  parentConfirms?: boolean;
}

function DocumentLink({
  document,
  onOpen,
  children,
}: {
  document: ConsentDocument;
  onOpen: (document: ConsentDocument, opener: HTMLElement) => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="rounded-sm font-medium text-primary underline decoration-primary/40 underline-offset-4 focus-ring hover:decoration-primary"
      onClick={(event) => onOpen(document, event.currentTarget)}
    >
      {children}
    </button>
  );
}

/**
 * The single consent box (decision R4): one unchecked checkbox for the terms of use, the privacy
 * notice, the data-protection information and the use of photographs in the member area. Each of
 * the four phrases opens its document in a dialog, with its version. The box carries no separate
 * photo choice; the form writes `privacy`, `terms` and `photo` all true from it.
 */
export function ConsentBox<TValues extends FieldValues>({
  control,
  name,
  onCheckedChange,
  versions,
  parentConfirms = false,
}: ConsentBoxProps<TValues>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<ConsentDocument | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const onOpen = (document: ConsentDocument, from: HTMLElement) => {
    opener.current = from;
    setOpen(document);
  };
  const version = (document: ConsentDocument) =>
    t('signup.consent.version', { version: versions?.[VERSION_KIND[document]] ?? '…' });

  return (
    <>
      <FormField
        control={control}
        name={name}
        render={({ field }) => (
          <FormItem className="flex flex-row items-start gap-3">
            <FormControl>
              <Checkbox
                ref={field.ref}
                checked={field.value === true}
                onCheckedChange={(checked) => {
                  field.onChange(checked === true);
                  onCheckedChange(checked === true);
                }}
                onBlur={field.onBlur}
                className="mt-0.5"
              />
            </FormControl>
            <div className="grid gap-2">
              <FormLabel className="leading-snug font-normal">
                <span>
                  <Trans
                    i18nKey="claim.consent.label"
                    components={{
                      terms: <DocumentLink document="terms" onOpen={onOpen} />,
                      privacy: <DocumentLink document="privacy" onOpen={onOpen} />,
                      dataProtection: <DocumentLink document="dataProtection" onOpen={onOpen} />,
                      photos: <DocumentLink document="photos" onOpen={onOpen} />,
                    }}
                  />
                </span>
              </FormLabel>
              {parentConfirms ? (
                <p className="text-sm text-muted-foreground">{t('claim.consent.parentConfirms')}</p>
              ) : null}
              <FormMessage />
            </div>
          </FormItem>
        )}
      />
      {open ? (
        <ResponsiveDialog
          open
          onOpenChange={(next) => {
            if (!next) setOpen(null);
          }}
          openerRef={opener}
          title={t(`claim.consent.documents.${open}.title`)}
          description={version(open)}
          footer={
            <Button type="button" onClick={() => setOpen(null)}>
              {t('common.actions.close')}
            </Button>
          }
        >
          <p className="text-sm text-muted-foreground">{t('signup.consent.placeholderDocuments')}</p>
          <p className="mt-3">{t(`claim.consent.documents.${open}.body`)}</p>
        </ResponsiveDialog>
      ) : null}
    </>
  );
}
