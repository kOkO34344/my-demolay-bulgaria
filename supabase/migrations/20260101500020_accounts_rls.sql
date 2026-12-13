-- RLS of the accounts tables. Policy names are <table>_<cmd>_<who>; every helper is set-based and
-- becomes an InitPlan. No INSERT, UPDATE or DELETE policy exists on any of these tables.
-- signup_drafts, signup_requests and rate_limits have no policy at all: only definer RPCs touch them.

-- Reference data: readable by anyone (registered in tests.lint_allow: anon_object and using_true).
create policy consent_documents_select_anon on public.consent_documents for select to anon using (true);
create policy consent_documents_select_authenticated on public.consent_documents for select to authenticated using (true);

-- Invitations: staff who may manage access or verify accounts see their chapters' invitations
-- (national holders of account.verify are not national_only, so chapters_for covers every chapter).
create policy invitations_select_staff on public.invitations for select to authenticated
  using (chapter_id = any ((select app.chapters_for('member.access.manage')) || (select app.chapters_for('account.verify'))));

-- Onboarding answers: the owner only, while active. Nobody else, including the system administrator.
create policy onboarding_answers_select_own on public.onboarding_answers for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));
