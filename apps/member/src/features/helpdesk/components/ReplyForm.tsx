import { zodResolver } from '@hookform/resolvers/zod';
import { SendIcon } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useCan, useSubject } from '@/auth';
import { applyServerErrors, FormErrorAlert, InfoNotice, TextareaField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useReplyTicket } from '@/data/hooks';
import type { TicketView } from '@/domain';
import { TICKET_BODY_MAX, ticketReplySchema } from '@/domain/schemas';
import { isOwnTicketReplyBlocked, MAX_TICKET_MESSAGES } from '@/domain/rules';

interface ReplyValues {
  body: string;
}

/**
 * Reply to a ticket. Replaced by an explanation when the ticket is closed, when it is the
 * answerer's own ticket (someone else must answer it; the repository refuses with `self_action`)
 * or when the thread is full. The text is never put in a toast or a title.
 */
export function ReplyForm({ ticket }: { ticket: TicketView }) {
  const { t } = useTranslation();
  const subject = useSubject();
  const canAnswer = useCan('helpdesk.answer');

  if (
    isOwnTicketReplyBlocked(subject?.userId ?? '', { requesterId: ticket.requester.id }, canAnswer)
  ) {
    return <InfoNotice tone="neutral">{t('helpdesk.reply.ownTicket')}</InfoNotice>;
  }
  if (ticket.status === 'closed') {
    return <InfoNotice tone="neutral">{t('helpdesk.reply.closedNotice')}</InfoNotice>;
  }
  if (ticket.messageCount >= MAX_TICKET_MESSAGES) {
    return <InfoNotice tone="warning">{t('helpdesk.reply.threadFull')}</InfoNotice>;
  }
  return <ReplyFields key={ticket.id} ticket={ticket} staff={canAnswer} />;
}

function ReplyFields({ ticket, staff }: { ticket: TicketView; staff: boolean }) {
  const { t } = useTranslation();
  const reply = useReplyTicket();
  const form = useForm<ReplyValues>({
    resolver: zodResolver(ticketReplySchema),
    defaultValues: { body: '' },
  });
  const body = useWatch({ control: form.control, name: 'body' });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await reply.mutateAsync({ ticketId: ticket.id, input: values });
      form.reset({ body: '' });
      toast.success(t('helpdesk.reply.sent'));
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  return (
    <Form {...form}>
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-3">
        <FormErrorAlert message={form.formState.errors.root?.message} />
        <TextareaField
          control={form.control}
          name="body"
          label={staff ? t('helpdesk.reply.labelStaff') : t('helpdesk.reply.label')}
          description={t('helpdesk.new.counter', { count: body.length, max: TICKET_BODY_MAX })}
          required
          rows={4}
        />
        <Button type="submit" className="self-end" disabled={reply.isPending}>
          {reply.isPending ? <Spinner aria-hidden="true" /> : <SendIcon aria-hidden="true" />}
          {t('helpdesk.reply.submit')}
        </Button>
      </form>
    </Form>
  );
}
