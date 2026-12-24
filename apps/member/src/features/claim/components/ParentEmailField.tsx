import type { Control, FieldValues, Path } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { TextField } from '@/components/common/FormFields';

/**
 * The parent's email, asked only of a claimant under 18. It never prefills, and is told apart from
 * the member's own address by the server.
 */
export function ParentEmailField<TValues extends FieldValues>({
  control,
  name,
}: {
  control: Control<TValues>;
  name: Path<TValues>;
}) {
  const { t } = useTranslation();
  return (
    <TextField
      control={control}
      name={name}
      label={t('claim.parentEmail.label')}
      description={t('claim.parentEmail.hint')}
      required
      inputProps={{ type: 'email', autoComplete: 'off', spellCheck: false, inputMode: 'email' }}
    />
  );
}
