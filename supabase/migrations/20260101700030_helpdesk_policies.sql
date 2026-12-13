-- Helpdesk row policies. helpdesk.answer is row-independent, so the staff policies use an InitPlan
-- `(select app.can_anywhere('helpdesk.answer'))`; the requester policies compare the row to auth.uid().
-- No direct-write policy and no `using (true)`: the RPCs are the only write path.

create policy helpdesk_tickets_select_requester on public.helpdesk_tickets for select to authenticated
  using (requester_id = (select auth.uid()) and (select app.is_active()));
create policy helpdesk_tickets_select_staff on public.helpdesk_tickets for select to authenticated
  using ((select app.can_anywhere('helpdesk.answer')));

create policy helpdesk_messages_select_requester on public.helpdesk_messages for select to authenticated
  using (ticket_requester_id = (select auth.uid()) and (select app.is_active()));
create policy helpdesk_messages_select_staff on public.helpdesk_messages for select to authenticated
  using ((select app.can_anywhere('helpdesk.answer')));
