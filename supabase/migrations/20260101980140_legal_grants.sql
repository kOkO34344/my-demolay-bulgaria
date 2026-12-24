-- M2i.2: grants. The three public functions are executable by signed-in users only; the helper by nobody but definer code.
-- consent_documents stays readable by anyone (reference data; its select grant and policies are unchanged).
revoke all on function public.consent_status(), public.consent_accept_current(text[], boolean, uuid),
  public.parent_consent_renew(uuid, uuid, boolean) from public, anon;
grant execute on function public.consent_status(), public.consent_accept_current(text[], boolean, uuid),
  public.parent_consent_renew(uuid, uuid, boolean) to authenticated;
revoke all on function internal.consent_status_for(uuid) from public, anon, authenticated;
