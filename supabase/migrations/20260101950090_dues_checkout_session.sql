-- The prepared card payment, read back by the payment-checkout function (M2f.5) with the caller's own token before it asks the
-- provider for the hosted page. The app prepares the session first (dues_checkout_prepare) and then hands the function only the
-- session id, so the amount and the reference always come from SQL, never from the client. Only the account that prepared the
-- session sees it (PT404 for anyone else, as for a session that does not exist), and only while it is pending and not expired
-- (PT409 dues.errors.sessionState). Reads only: nothing is written and nothing is audited (dues.checkout_started was audited when
-- the session was prepared). Not declared stable, so it sees a session prepared earlier in the same statement.
create function public.dues_checkout_session(p_session uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.dues_caller();
  v public.dues_provider_sessions%rowtype;
begin
  select * into v from public.dues_provider_sessions x where x.id = p_session and x.created_by = v_uid;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v.state <> 'pending' or v.expires_at <= internal.now() then
    perform internal.raise_conflict('dues.errors.sessionState');
  end if;
  return pg_catalog.jsonb_build_object(
    'sessionId', v.id,
    'personId', v.subject_key,
    'ledger', v.ledger,
    'amountCents', v.amount_cents,
    'currency', v.currency,
    'reference', v.reference,
    'expiresAt', v.expires_at,
    'providerSessionId', v.provider_session_id);
end $$;

revoke all on function public.dues_checkout_session(uuid) from public, anon;
grant execute on function public.dues_checkout_session(uuid) to authenticated;
