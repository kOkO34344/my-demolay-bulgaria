import type { ReactElement, ReactNode } from 'react';
import { type Control, type FieldValues, type Path } from 'react-hook-form';
import { Trans, useTranslation } from 'react-i18next';

import { Checkbox } from '@/components/ui/checkbox';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import type { ConsentKind } from '@/domain';
import { DEFAULT_LEGAL_PATHS, type LegalPaths } from '@/features/legal/legalPaths';
import type { LegalSlug } from '@/features/legal/legalContent';

function DocumentLink({
  slug,
  paths,
  children,
}: {
  slug: LegalSlug;
  paths: LegalPaths;
  children?: ReactNode;
}) {
  // A new tab: what has been typed in the form is kept (the form state is the page's own).
  return (
    <a
      href={paths.document(slug)}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-sm font-medium text-primary underline decoration-primary/40 underline-offset-4 focus-ring hover:decoration-primary"
    >
      {children}
    </a>
  );
}

const LINKS: Record<ConsentKind, readonly LegalSlug[]> = {
  terms: ['terms', 'youth', 'parent'],
  privacy: ['privacy'],
  photo: ['photo'],
};

function componentsFor(kind: ConsentKind, paths: LegalPaths): Record<string, ReactElement> {
  return Object.fromEntries(
    LINKS[kind].map((slug) => [slug, <DocumentLink key={slug} slug={slug} paths={paths} />]),
  );
}

export interface ConsentBoxesProps<TValues extends FieldValues> {
  control: Control<TValues>;
  /** The form fields: terms and privacy are required; photo is optional and unticked. */
  names: { terms: Path<TValues>; privacy: Path<TValues>; photo?: Path<TValues> };
  /** Called with the new state of a box (the form may copy it elsewhere). */
  onCheckedChange?: (kind: ConsentKind, checked: boolean) => void;
  /** Document versions by consent kind, from the sign-up options. */
  versions: Partial<Record<ConsentKind, string>> | undefined;
  /** Under 14: a parent confirms the consents, and nothing is stored from these boxes meanwhile. */
  parentConfirms?: boolean;
  paths?: LegalPaths;
}

function Box<TValues extends FieldValues>({
  control,
  name,
  kind,
  required,
  version,
  paths,
  onCheckedChange,
}: {
  control: Control<TValues>;
  name: Path<TValues>;
  kind: ConsentKind;
  required: boolean;
  version: string | undefined;
  paths: LegalPaths;
  onCheckedChange?: (kind: ConsentKind, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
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
                onCheckedChange?.(kind, checked === true);
              }}
              onBlur={field.onBlur}
              aria-required={required}
              className="mt-0.5"
            />
          </FormControl>
          <div className="grid gap-1">
            <FormLabel className="leading-snug font-normal">
              <span>
                <Trans i18nKey={`legal.boxes.${kind}`} components={componentsFor(kind, paths)} />
              </span>
            </FormLabel>
            <p className="text-sm text-muted-foreground">
              {t('legal.boxes.version', { version: version ?? '…' })}
              {kind === 'photo' ? ` · ${t('legal.boxes.photoHint')}` : ''}
            </p>
            <FormMessage />
          </div>
        </FormItem>
      )}
    />
  );
}

/**
 * The three separate consent boxes of signup and re-acceptance (owner decision C6): (1) the terms
 * of use, with the youth protection policy and the parent consent linked in the label (required),
 * (2) the privacy notice and data protection (required), (3) the photo consent (optional, separate,
 * unticked). Each label links its documents, each box shows its own version and each required box
 * has its own error text. The three are recorded as three rows, each with its own version.
 */
export function ConsentBoxes<TValues extends FieldValues>({
  control,
  names,
  onCheckedChange,
  versions,
  parentConfirms = false,
  paths = DEFAULT_LEGAL_PATHS,
}: ConsentBoxesProps<TValues>) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t('legal.boxes.label')} className="flex flex-col gap-4">
      <Box
        control={control}
        name={names.terms}
        kind="terms"
        required
        version={versions?.terms}
        paths={paths}
        onCheckedChange={onCheckedChange}
      />
      <Box
        control={control}
        name={names.privacy}
        kind="privacy"
        required
        version={versions?.privacy}
        paths={paths}
        onCheckedChange={onCheckedChange}
      />
      {names.photo ? (
        <Box
          control={control}
          name={names.photo}
          kind="photo"
          required={false}
          version={versions?.photo}
          paths={paths}
          onCheckedChange={onCheckedChange}
        />
      ) : null}
      {parentConfirms ? (
        <p className="text-sm text-muted-foreground">{t('legal.boxes.parentConfirms')}</p>
      ) : null}
    </div>
  );
}
