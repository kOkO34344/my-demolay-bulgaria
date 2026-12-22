-- Services (M4b.1): the outbox functions of the sender. service_role has no grant on members or
-- member_private, so the recipient address and language are read here, and claiming is atomic (row locks
-- with skip locked plus a lease) so two workers never send the same row.

-- The one place that reads members.language for the senders.
create function internal.member_language(p_user_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select m.language from public.members m where m.user_id = p_user_id and m.language in ('bg', 'en')),
    'bg')
$$;
revoke all on function internal.member_language(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Due immediate rows, account notices first. A row whose member has no address is skipped. The
-- member's status is deliberately not checked: a suspension notice is queued while the member is
-- active and sent after the status changed. A pending row that already used its five attempts lost its
-- worker during the last one (no outcome was recorded): it fails here instead of being sent for ever.
-- ---------------------------------------------------------------------------------------------
create function public.outbox_claim(p_limit int default 20, p_worker text default 'worker', p_lease_seconds int default 120)
returns table (id uuid, user_id uuid, category text, key text, params jsonb, attempts int, email text, language text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_now timestamptz := internal.now();
begin
  return query
  with due as (
    select o.id, nullif(pg_catalog.btrim(mp.email::text), '') as email
      from public.email_outbox o
      left join public.member_private mp on mp.user_id = o.user_id
     where o.state = 'pending' and o.mode = 'immediate' and o.next_attempt_at <= v_now
       and (o.locked_until is null or o.locked_until < v_now)
     order by (o.category = 'account') desc, o.created_at, o.id
     limit greatest(coalesce(p_limit, 20), 0)
     for update of o skip locked
  ), skipped as (
    update public.email_outbox o
       set state = 'skipped', last_error = 'no_address', locked_by = null, locked_until = null
      from due d
     where o.id = d.id and d.email is null
  ), exhausted as (
    update public.email_outbox o
       set state = 'failed', last_error = coalesce(o.last_error, 'worker_lost'), locked_by = null, locked_until = null
      from due d
     where o.id = d.id and d.email is not null and o.attempts >= 5
  ), claimed as (
    update public.email_outbox o
       set locked_by = p_worker,
           locked_until = v_now + pg_catalog.make_interval(secs => greatest(coalesce(p_lease_seconds, 120), 0)),
           attempts = o.attempts + 1
      from due d
     where o.id = d.id and d.email is not null and o.attempts < 5
    returning o.id, o.user_id, o.category, o.key, o.params, o.attempts, d.email, o.created_at
  )
  select c.id, c.user_id, c.category, c.key, c.params, c.attempts, c.email, internal.member_language(c.user_id)
    from claimed c
   order by (c.category = 'account') desc, c.created_at, c.id;
end $$;

-- ---------------------------------------------------------------------------------------------
-- One digest per member whose current digest setting equals the period: up to 30 oldest rows.
-- A retry run (p_retry_only) takes only rows that an earlier run touched: claimed (attempts) or given
-- back with a later time (next_attempt_at). A new row waits for the run of its period, and the retried
-- digest holds the same rows, so it keeps its idempotency key.
-- ---------------------------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------------------------
-- Outcome of a send. Only pending rows change. A transient failure waits 1, 5, 15 and 60 minutes
-- and the fifth attempt is the last one (claim counts the attempt before the send).
-- ---------------------------------------------------------------------------------------------
create function public.outbox_complete(
  p_ids uuid[], p_outcome text, p_error text default null, p_provider_id text default null,
  p_retry_at timestamptz default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := internal.now();
  v_error text := pg_catalog.left(p_error, 80);
  v_delays constant int[] := array[1, 5, 15, 60];
  v_count int;
begin
  if p_outcome is null or p_outcome not in ('sent', 'transient', 'permanent', 'skipped', 'release') then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_outcome"}');
  end if;

  update public.email_outbox o
     set state = case
           when p_outcome = 'sent' then 'sent'
           when p_outcome = 'permanent' then 'failed'
           when p_outcome = 'skipped' then 'skipped'
           when p_outcome = 'transient' and o.attempts >= 5 then 'failed'
           else 'pending'
         end,
         sent_at = case when p_outcome = 'sent' then v_now else o.sent_at end,
         provider_id = case when p_outcome = 'sent' then p_provider_id else o.provider_id end,
         attempts = case when p_outcome = 'release' then greatest(o.attempts - 1, 0) else o.attempts end,
         next_attempt_at = case
           when p_outcome = 'release' then coalesce(p_retry_at, v_now + interval '5 minutes')
           when p_outcome = 'transient' and o.attempts < 5
             then v_now + pg_catalog.make_interval(mins => v_delays[greatest(o.attempts, 1)])
           else o.next_attempt_at
         end,
         last_error = case when p_outcome = 'sent' then null else v_error end,
         locked_by = null,
         locked_until = null
   where o.id = any (p_ids) and o.state = 'pending';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke all on function public.outbox_claim(int, text, int), public.outbox_claim_digests(text, int, text, int, boolean),
  public.outbox_complete(uuid[], text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.outbox_claim(int, text, int), public.outbox_claim_digests(text, int, text, int, boolean),
  public.outbox_complete(uuid[], text, text, text, timestamptz) to service_role;
