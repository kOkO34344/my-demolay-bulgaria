import { zodResolver } from '@hookform/resolvers/zod';
import { SendIcon } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  applyServerErrors,
  FormErrorAlert,
  ResponsiveDialog,
  SelectField,
  TextareaField,
  TextField,
  UnsavedChangesGuard,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useCreateTicket } from '@/data/hooks';
import { TICKET_CATEGORIES, type TicketCreateInput } from '@/domain';
import {
  TICKET_BODY_MAX,
  TICKET_SUBJECT_MAX,
  ticketCreateSchema,
  type TicketCreateValues,
} from '@/domain/schemas';

const EMPTY: TicketCreateValues = { category: '' as never, subject: '', body: '' };

export interface NewTicketDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the new ticket's id (the page opens the drawer on it). */
  onCreated: (ticketId: string) => void;
}

/** "New ticket": category, subject and message. The cap error and field errors map to the form. */
export function NewTicketDialog({ open, onOpenChange, onCreated }: NewTicketDialogProps) {
  const { t } = useTranslation();
  const create = useCreateTicket();
  const form = useForm<TicketCreateValues, unknown, TicketCreateInput>({
    resolver: zodResolver(ticketCreateSchema),
    defaultValues: EMPTY,
  });
  const subject = useWatch({ control: form.control, name: 'subject' });
  const body = useWatch({ control: form.control, name: 'body' });

  const close = (next: boolean) => {
    if (!next) form.reset(EMPTY);
    onOpenChange(next);
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const ticket = await create.mutateAsync(values);
      toast.success(t('helpdesk.new.created'));
      form.reset(EMPTY);
      onOpenChange(false);
      onCreated(ticket.id);
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  return (
    <>
      <UnsavedChangesGuard when={open && form.formState.isDirty} />
      <ResponsiveDialog
        open={open}
        onOpenChange={close}
        title={t('helpdesk.new.title')}
        description={t('helpdesk.new.description')}
        footer={
          <>
            <Button variant="outline" onClick={() => close(false)}>
              {t('common.actions.cancel')}
            </Button>
            <Button type="submit" form="new-ticket-form" disabled={create.isPending}>
              {create.isPending ? <Spinner aria-hidden="true" /> : <SendIcon aria-hidden="true" />}
              {t('helpdesk.new.submit')}
            </Button>
          </>
        }
      >
        <Form {...form}>
          <form
            id="new-ticket-form"
            onSubmit={(event) => void onSubmit(event)}
            noValidate
            className="flex flex-col gap-4"
          >
            <FormErrorAlert message={form.formState.errors.root?.message} />
            <SelectField
              control={form.control}
              name="category"
              label={t('helpdesk.new.category')}
              placeholder={t('helpdesk.new.categoryPlaceholder')}
              required
              options={TICKET_CATEGORIES.map((category) => ({
                value: category,
                label: t(`helpdesk.categories.${category}`),
              }))}
            />
            <TextField
              control={form.control}
              name="subject"
              label={t('helpdesk.new.subject')}
              description={t('helpdesk.new.counter', {
                count: subject.length,
                max: TICKET_SUBJECT_MAX,
              })}
              required
            />
            <TextareaField
              control={form.control}
              name="body"
              label={t('helpdesk.new.body')}
              description={t('helpdesk.new.counter', { count: body.length, max: TICKET_BODY_MAX })}
              required
              rows={5}
            />
          </form>
        </Form>
      </ResponsiveDialog>
    </>
  );
}
