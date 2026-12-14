import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { useForm, useFormState, useWatch, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { applyServerErrors } from '@/components/common/formErrors';
import {
  FormErrorAlert,
  SelectField,
  SwitchField,
  TextareaField,
  TextField,
} from '@/components/common/FormFields';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { InfoNotice } from '@/components/common/InfoNotice';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey, isConflict } from '@/data/errors';
import {
  useCreateMapping,
  useImportedPositions,
  useRoleDefinitions,
  useUpdateMapping,
} from '@/data/hooks';
import type { PositionRoleMapping } from '@/domain';
import { positionMappingInputSchema } from '@/domain/schemas';
import { LIMITS } from '@/domain/schemas/common';
import { labelKeys } from '@/i18n/labels';

import {
  NO_ROLE,
  emptyMappingForm,
  isMappableRole,
  mappingToForm,
  scopeLevelAfterRoleChange,
  scopeLevelsForRole,
  toMappingInput,
  type MappingFormValues,
} from './mappingForm';
import { MappingPreview } from './MappingPreview';

const FORM_ID = 'mapping-form';
const CODE_LIST_ID = 'mapping-imported-codes';

/** Validates what the repository would receive (trimmed text, "none" as a null role). */
const inputResolver = zodResolver(positionMappingInputSchema);
const mappingResolver = ((values: MappingFormValues, context: unknown, options: unknown) =>
  inputResolver(
    toMappingInput(values),
    context,
    options as never,
  )) as unknown as Resolver<MappingFormValues>;

export interface MappingFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The mapping to edit, or null to create one. */
  mapping: PositionRoleMapping | null;
  /** Pre-fills a new mapping from an imported position (`?position=`). */
  prefillCode?: string | null;
}

/** Create or edit a mapping. Mounted only while open, so the form always starts fresh. */
export function MappingFormDialog({
  open,
  onOpenChange,
  mapping,
  prefillCode,
}: MappingFormDialogProps) {
  if (!open) return null;
  return (
    <MappingFormBody onOpenChange={onOpenChange} mapping={mapping} prefillCode={prefillCode} />
  );
}

function MappingFormBody({
  onOpenChange,
  mapping,
  prefillCode,
}: {
  onOpenChange: (open: boolean) => void;
  mapping: PositionRoleMapping | null;
  prefillCode?: string | null;
}) {
  const { t } = useTranslation();
  const create = useCreateMapping();
  const update = useUpdateMapping();
  const positions = useImportedPositions();
  const definitions = useRoleDefinitions();

  const [defaultValues] = useState<MappingFormValues>(() => {
    if (mapping) return mappingToForm(mapping);
    const known = positions.data?.find((p) => p.code === (prefillCode ?? '').toUpperCase());
    return emptyMappingForm(prefillCode ? { code: prefillCode, title: known?.title } : undefined);
  });
  const form = useForm<MappingFormValues>({ resolver: mappingResolver, defaultValues });
  const { isDirty, errors, isSubmitting } = useFormState({ control: form.control });
  const code = useWatch({ control: form.control, name: 'positionCode' });
  const role = useWatch({ control: form.control, name: 'role' });
  const scopeLevel = useWatch({ control: form.control, name: 'scopeLevel' });

  // The code is upper-cased as typed.
  useEffect(() => {
    if (code !== code.toUpperCase()) {
      form.setValue('positionCode', code.toUpperCase(), { shouldDirty: true });
    }
  }, [code, form]);

  // A role the current level does not fit moves the level to one the role allows.
  useEffect(() => {
    const next = scopeLevelAfterRoleChange(role === NO_ROLE ? null : role, scopeLevel);
    if (next !== scopeLevel) form.setValue('scopeLevel', next, { shouldDirty: true });
  }, [role, scopeLevel, form]);

  // A late-loaded title for a pre-filled code (the imported positions arrive after the first paint).
  useEffect(() => {
    if (mapping || !prefillCode || !positions.data) return;
    const known = positions.data.find((p) => p.code === prefillCode.toUpperCase());
    if (!known) return;
    const state = form.getFieldState('positionTitle.en');
    if (!state.isDirty && form.getValues('positionTitle.en') === '') {
      form.setValue('positionTitle.en', known.title.en);
      form.setValue('positionTitle.bg', known.title.bg);
      form.reset(form.getValues());
    }
  }, [mapping, prefillCode, positions.data, form]);

  const submit = form.handleSubmit(async () => {
    const input = toMappingInput(form.getValues());
    try {
      if (mapping) await update.mutateAsync({ id: mapping.id, input });
      else await create.mutateAsync(input);
      toast.success(t(mapping ? 'accessMappings.toasts.updated' : 'accessMappings.toasts.created'));
      form.reset(form.getValues());
      onOpenChange(false);
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      if (isConflict(caught) && caught.reasonKey === 'admin.errors.mappingDuplicate') {
        // A clash of code and priority belongs to the priority field.
        form.setError('priority', { type: 'server', message: caught.reasonKey });
        form.setFocus('priority');
        return;
      }
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  const roleOptions = [
    { value: NO_ROLE, label: t('accessMappings.noRole') },
    ...(definitions.data ?? [])
      .filter((d) => isMappableRole(d.role))
      .sort((a, b) => b.rank - a.rank)
      .map((d) => ({ value: d.role, label: t(labelKeys.role(d.role)) })),
  ];
  const levelOptions = scopeLevelsForRole(role === NO_ROLE ? null : role).map((level) => ({
    value: level,
    label: t(labelKeys.scopeLevel(level)),
  }));

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      title={t(mapping ? 'accessMappings.form.editTitle' : 'accessMappings.form.createTitle')}
      description={t('accessMappings.form.description')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} disabled={isSubmitting}>
            {isSubmitting ? <Spinner aria-hidden="true" /> : null}
            {isSubmitting
              ? t('accessMappings.form.saving')
              : t(mapping ? 'common.actions.saveChanges' : 'common.actions.create')}
          </Button>
        </>
      }
    >
      <Form {...form}>
        <form
          id={FORM_ID}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex scroll-pb-32 flex-col gap-4"
        >
          <UnsavedChangesGuard when={isDirty && !isSubmitting} />
          <InfoNotice tone="info">{t('accessMappings.form.notice')}</InfoNotice>
          <FormErrorAlert message={errors.root?.message} />

          <TextField
            control={form.control}
            name="positionCode"
            label={t('accessMappings.form.code')}
            description={t('accessMappings.form.codeHint')}
            required
            inputProps={{
              maxLength: 64,
              autoComplete: 'off',
              autoCapitalize: 'characters',
              spellCheck: false,
              list: CODE_LIST_ID,
            }}
          />
          <datalist id={CODE_LIST_ID}>
            {(positions.data ?? []).map((p) => (
              <option key={p.code} value={p.code} />
            ))}
          </datalist>

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="positionTitle.en"
              label={t('accessMappings.form.titleEn')}
              required
              inputProps={{ lang: 'en', maxLength: LIMITS.title }}
            />
            <TextField
              control={form.control}
              name="positionTitle.bg"
              label={t('accessMappings.form.titleBg')}
              required
              inputProps={{ lang: 'bg', maxLength: LIMITS.title }}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              control={form.control}
              name="role"
              label={t('accessMappings.form.role')}
              required
              options={roleOptions}
            />
            <SelectField
              control={form.control}
              name="scopeLevel"
              label={t('accessMappings.form.scope')}
              required
              options={levelOptions}
            />
          </div>

          <TextField
            control={form.control}
            name="priority"
            label={t('accessMappings.form.priority')}
            description={t('accessMappings.form.priorityHint')}
            required
            inputProps={{ type: 'number', inputMode: 'numeric', min: 0, max: LIMITS.priority }}
          />
          <SwitchField
            control={form.control}
            name="active"
            label={t('accessMappings.form.active')}
            description={t('accessMappings.form.activeHint')}
          />
          <TextareaField
            control={form.control}
            name="notes"
            label={t('accessMappings.form.notes')}
            rows={3}
            maxLength={LIMITS.notes}
            optional
          />

          <MappingPreview code={code} />
        </form>
      </Form>
    </ResponsiveDialog>
  );
}
