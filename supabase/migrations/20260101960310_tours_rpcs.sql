-- M2g.10: the tour keys and the three own-row RPCs. The card sets themselves live in the app
-- (apps/member/src/features/tours/tourSets.ts); the database only knows which keys exist.

-- The set keys the app may record. `active_dues` is reserved for the dues cards (M2f): it has no cards yet.
create function internal.tour_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['member', 'active_dues', 'parent', 'ch_mc', 'ch_sec', 'ch_treas', 'ch_chairman',
               'national', 'nat_treas', 'sysadmin', 'install']
$$;

-- The caller's seen keys, in a stable order.
create function public.tours_seen_mine() returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  return coalesce((select pg_catalog.array_agg(t.tour_key order by t.tour_key)
                     from public.tours_seen t where t.user_id = v_uid), '{}'::text[]);
end $$;

-- Marks 1 to 20 keys seen. Every key must be in the allowlist; a repeat is a no-op. Returns the seen keys.
create function public.tours_mark_seen(p_keys text[]) returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_keys text[];
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_keys is null or pg_catalog.cardinality(p_keys) not between 1 and 20 then
    perform internal.raise_validation('toursDb.errors.keyCount', pg_catalog.jsonb_build_object('keys', 'toursDb.errors.keyCount'));
  end if;
  if exists (select 1 from pg_catalog.unnest(p_keys) k where k is null or k <> all (internal.tour_keys())) then
    perform internal.raise_validation('toursDb.errors.unknownKey', pg_catalog.jsonb_build_object('keys', 'toursDb.errors.unknownKey'));
  end if;
  select pg_catalog.array_agg(distinct k) into v_keys from pg_catalog.unnest(p_keys) k;
  insert into public.tours_seen (user_id, tour_key)
    select v_uid, k from pg_catalog.unnest(v_keys) k
    on conflict (user_id, tour_key) do nothing;
  return coalesce((select pg_catalog.array_agg(t.tour_key order by t.tour_key)
                     from public.tours_seen t where t.user_id = v_uid), '{}'::text[]);
end $$;

-- "Show the tour again": forgets everything the caller has seen.
create function public.tours_reset_mine() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  delete from public.tours_seen where user_id = v_uid;
end $$;
