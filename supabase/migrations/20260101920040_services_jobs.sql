-- Services (M4b.1): what the scheduled jobs call: the audit checkpoint, the storage sweep lists (the
-- function deletes objects through the Storage API, never here), purges and the job log.

-- ---------------------------------------------------------------------------------------------
-- The head of the audit chain, checked against the previous checkpoint: a changed or removed earlier
-- head, a broken chain or a head that went backwards sets chain_ok to false.
-- ---------------------------------------------------------------------------------------------
create function public.audit_checkpoint_take() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_head jsonb;
  v_seq bigint;
  v_hash text;
  v_bad bigint;
  v_ok boolean;
  v_prev public.audit_checkpoints%rowtype;
  v_row public.audit_checkpoints%rowtype;
begin
  v_head := internal.audit_head();
  v_seq := coalesce((v_head ->> 'seq')::bigint, 0);
  v_hash := coalesce(v_head ->> 'row_hash', pg_catalog.repeat('0', 64));
  v_bad := internal.audit_verify();
  select * into v_prev from public.audit_checkpoints c order by c.id desc limit 1;
  v_ok := v_bad is null;
  if v_prev.id is not null then
    v_ok := v_ok and v_seq >= v_prev.seq and (
      v_prev.seq = 0
      or exists (select 1 from public.audit_log a
                  where a.seq = v_prev.seq and pg_catalog.encode(a.row_hash, 'hex') = v_prev.row_hash));
  end if;
  insert into public.audit_checkpoints (seq, row_hash, chain_ok, first_bad_seq)
  values (v_seq, v_hash, v_ok, v_bad)
  returning * into v_row;
  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'seq', v_row.seq,
    'rowHash', v_row.row_hash,
    'chainOk', v_row.chain_ok,
    'firstBadSeq', v_row.first_bad_seq,
    'previous', case when v_prev.id is null then null
                     else pg_catalog.jsonb_build_object('seq', v_prev.seq, 'rowHash', v_prev.row_hash) end,
    'takenAt', internal.iso(v_row.taken_at));
end $$;

create function public.audit_checkpoint_mark(p_id bigint, p_delivery text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_delivery is null or p_delivery not in ('email', 'none', 'failed') then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_delivery"}');
  end if;
  update public.audit_checkpoints set delivery = p_delivery, delivered_at = internal.now() where id = p_id;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Storage sweeps (lists only)
-- ---------------------------------------------------------------------------------------------
create function public.storage_orphans(p_bucket text, p_min_age interval default '24 hours', p_limit int default 200)
returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_bucket is null or p_bucket not in ('post-photos', 'avatars', 'event-images') then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_bucket"}');
  end if;
  return query
  select o.name
    from storage.objects o
   where o.bucket_id = p_bucket
     and o.created_at < internal.now() - coalesce(p_min_age, interval '24 hours')
     and case p_bucket
           when 'post-photos' then not exists (select 1 from public.post_photos p where p.storage_path = o.name)
           when 'avatars' then not exists (select 1 from public.members m where m.avatar_path = o.name)
           else not exists (select 1 from public.events e where e.image_path = o.name)
         end
   order by o.created_at, o.name
   limit greatest(coalesce(p_limit, 200), 0);
end $$;

-- The per-request watermarked ritual copies. Reservation paths start with a user id, so the prefix
-- cannot collide with a real resource.
create function public.watermark_leftovers(p_min_age interval default '1 hour', p_limit int default 200)
returns setof text
language sql stable security definer set search_path = '' as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'resources'
     and pg_catalog.starts_with(o.name, '_watermarked/')
     and o.created_at < internal.now() - coalesce(p_min_age, interval '1 hour')
   order by o.created_at, o.name
   limit greatest(coalesce(p_limit, 200), 0)
$$;

-- Upload reservations nobody consumed. Superseded versions of a resource are kept (version history).
create function public.resource_uploads_expired(p_limit int default 100)
returns table (id uuid, storage_path text)
language sql stable security definer set search_path = '' as $$
  select u.id, u.storage_path
    from public.resource_uploads u
   where u.consumed_at is null and u.created_at < internal.now() - interval '24 hours'
   order by u.created_at, u.id
   limit greatest(coalesce(p_limit, 100), 0)
$$;

create function public.resource_uploads_forget(p_ids uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  delete from public.resource_uploads u where u.id = any (p_ids) and u.consumed_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Purges and the job log
-- ---------------------------------------------------------------------------------------------
create function public.service_purge_registry_rows() returns int
language sql security definer set search_path = '' as $$
  select internal.purge_registry_rows()
$$;

-- audit_checkpoints and resource_download_log are never purged (decision 17). The sink table exists
-- only where seeds run, so it is reached by dynamic SQL and the function still works in production.
create function public.purge_service_data() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := internal.now();
  v_outbox int;
  v_failed int;
  v_counters int;
  v_jobs int;
  v_sink int := 0;
begin
  delete from public.email_outbox o
   where o.state in ('sent', 'skipped') and coalesce(o.sent_at, o.created_at) < v_now - interval '30 days';
  get diagnostics v_outbox = row_count;
  delete from public.email_outbox o where o.state = 'failed' and o.created_at < v_now - interval '90 days';
  get diagnostics v_failed = row_count;
  delete from public.service_counters c where c.window_start < v_now - interval '2 days';
  get diagnostics v_counters = row_count;
  delete from public.job_runs j where j.finished_at < v_now - interval '90 days';
  get diagnostics v_jobs = row_count;
  if pg_catalog.to_regclass('tests.sink_messages') is not null then
    execute 'delete from tests.sink_messages where created_at < $1' using v_now - interval '3 days';
    get diagnostics v_sink = row_count;
  end if;
  return pg_catalog.jsonb_build_object(
    'outboxDone', v_outbox, 'outboxFailed', v_failed, 'counters', v_counters, 'jobRuns', v_jobs, 'sinkMessages', v_sink);
end $$;

-- The summary holds counts only. Above 2 KB it is replaced by the start of its text.
create function public.job_run_record(p_job text, p_ok boolean, p_summary jsonb default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_summary jsonb := coalesce(p_summary, '{}'::jsonb);
begin
  if p_job is null or p_job = '' or p_ok is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_job"}');
  end if;
  if pg_catalog.octet_length(v_summary::text) > 2048 then
    v_summary := pg_catalog.jsonb_build_object('truncated', true, 'head', pg_catalog.left(v_summary::text, 480));
  end if;
  insert into public.job_runs (job, ok, summary) values (pg_catalog.left(p_job, 80), p_ok, v_summary);
end $$;

revoke all on function public.audit_checkpoint_take(), public.audit_checkpoint_mark(bigint, text),
  public.storage_orphans(text, interval, int), public.watermark_leftovers(interval, int),
  public.resource_uploads_expired(int), public.resource_uploads_forget(uuid[]), public.service_purge_registry_rows(),
  public.purge_service_data(), public.job_run_record(text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.audit_checkpoint_take(), public.audit_checkpoint_mark(bigint, text),
  public.storage_orphans(text, interval, int), public.watermark_leftovers(interval, int),
  public.resource_uploads_expired(int), public.resource_uploads_forget(uuid[]), public.service_purge_registry_rows(),
  public.purge_service_data(), public.job_run_record(text, boolean, jsonb) to service_role;
