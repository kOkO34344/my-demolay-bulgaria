-- outbox_claim_digests gets a fifth parameter (M4b.10). The function of 20260101920020 is replaced as a
-- whole: another parameter makes another function, and two of them would make a call with fewer
-- arguments ambiguous.
--
-- A retry run (p_retry_only) takes only rows that an earlier run touched: claimed (attempts) or given
-- back with a later time (next_attempt_at). A new row waits for the run of its period, and the retried
-- digest holds the same rows, so it keeps its idempotency key.
drop function public.outbox_claim_digests(text, int, text, int);

create function public.outbox_claim_digests(
  p_period text, p_limit_users int default 25, p_worker text default 'worker', p_lease_seconds int default 300,
  p_retry_only boolean default false)
returns table (user_id uuid, email text, language text, ids uuid[], items jsonb)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_now timestamptz := internal.now();
  v_member record;
  v_ids uuid[];
  v_items jsonb;
begin
  if p_period is null or p_period not in ('daily', 'weekly') then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_period"}');
  end if;

  -- Members who turned the digest off since the row was queued get the rows one by one. No
  -- preference row means the default, which is off.
  update public.email_outbox o
     set mode = 'immediate'
   where o.state = 'pending' and o.mode = 'digest'
     and coalesce((select p.digest from public.notification_prefs p where p.user_id = o.user_id), 'off') = 'off';

  update public.email_outbox o
     set state = 'skipped', last_error = 'no_address', locked_by = null, locked_until = null
    from public.notification_prefs p
   where p.user_id = o.user_id and p.digest = p_period
     and o.state = 'pending' and o.mode = 'digest' and o.next_attempt_at <= v_now
     and (o.locked_until is null or o.locked_until < v_now)
     and not exists (select 1 from public.member_private mp
                      where mp.user_id = o.user_id and nullif(pg_catalog.btrim(mp.email::text), '') is not null);

  -- the same end as in outbox_claim for rows whose worker was lost during the fifth attempt
  update public.email_outbox o
     set state = 'failed', last_error = coalesce(o.last_error, 'worker_lost'), locked_by = null, locked_until = null
   where o.state = 'pending' and o.mode = 'digest' and o.attempts >= 5
     and (o.locked_until is null or o.locked_until < v_now);

  for v_member in
    select o.user_id as uid, mp.email::text as address
      from public.email_outbox o
      join public.notification_prefs p on p.user_id = o.user_id and p.digest = p_period
      join public.member_private mp on mp.user_id = o.user_id
     where o.state = 'pending' and o.mode = 'digest' and o.next_attempt_at <= v_now
       and (o.locked_until is null or o.locked_until < v_now)
       and (not coalesce(p_retry_only, false) or o.attempts > 0 or o.next_attempt_at > o.created_at)
     group by o.user_id, mp.email
     order by pg_catalog.min(o.created_at), o.user_id
     limit greatest(coalesce(p_limit_users, 25), 0)
  loop
    with due as (
      select o.id
        from public.email_outbox o
       where o.user_id = v_member.uid and o.state = 'pending' and o.mode = 'digest' and o.next_attempt_at <= v_now
         and (o.locked_until is null or o.locked_until < v_now)
         and (not coalesce(p_retry_only, false) or o.attempts > 0 or o.next_attempt_at > o.created_at)
       order by o.created_at, o.id
       limit 30
       for update skip locked
    ), claimed as (
      update public.email_outbox o
         set locked_by = p_worker,
             locked_until = v_now + pg_catalog.make_interval(secs => greatest(coalesce(p_lease_seconds, 300), 0)),
             attempts = o.attempts + 1
        from due d
       where o.id = d.id
      returning o.id, o.category, o.key, o.params, o.created_at
    )
    select pg_catalog.array_agg(c.id order by c.created_at, c.id),
           pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'id', c.id, 'category', c.category, 'key', c.key, 'params', c.params,
             'createdAt', internal.iso(c.created_at)) order by c.created_at, c.id)
      into v_ids, v_items
      from claimed c;
    -- another worker may have taken every row between the two statements
    if v_ids is not null then
      return query select v_member.uid, v_member.address, internal.member_language(v_member.uid), v_ids, v_items;
    end if;
  end loop;
end $$;

revoke all on function public.outbox_claim_digests(text, int, text, int, boolean) from public, anon, authenticated;
grant execute on function public.outbox_claim_digests(text, int, text, int, boolean) to service_role;
