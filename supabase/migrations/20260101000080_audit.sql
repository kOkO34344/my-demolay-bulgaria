-- Audit: action codes, the append-only hash-chained log, append and verification, and the
-- commit-time guard (internal.require_audit) that makes an unaudited write to a registered table fail.
-- This file defines internal.is_seeding(); `dm.seeding` appears nowhere else outside supabase/seeds
-- and supabase/tests/database/00_harness_smoke.sql (scripts/check-migrations.sh --lint).

create table app.audit_actions (
  code       text primary key check (code ~ '^[a-z_]+(\.[a-z_]+)+$'),
  created_at timestamptz not null default internal.now()
);
alter table app.audit_actions enable row level security;
alter table app.audit_actions force row level security;
revoke all on app.audit_actions from public, anon, authenticated, service_role;

-- Every code of AUDIT_ACTIONS (apps/member/src/domain/types/audit.ts) plus the codes the foundation
-- writes itself. Domains add their own codes from their band (insert ... on conflict do nothing).
insert into app.audit_actions (code) values
  ('auth.login'),
  ('auth.logout'),
  ('auth.login_failed'),
  ('auth.lockout'),
  ('auth.password_changed'),
  ('auth.password_reset'),
  ('post.created'),
  ('post.updated'),
  ('post.submitted'),
  ('post.withdrawn'),
  ('post.published'),
  ('post.returned'),
  ('post.archived'),
  ('post.restored'),
  ('post.public_approved'),
  ('event.created'),
  ('event.updated'),
  ('event.published'),
  ('event.cancelled'),
  ('event.capacity_changed'),
  ('event.visibility_changed'),
  ('event.note_added'),
  ('attendance.recorded'),
  ('resource.created'),
  ('resource.updated'),
  ('resource.archived'),
  ('resource.restored'),
  ('resource.downloaded'),
  ('member.status_changed'),
  ('member.profile_updated'),
  ('account.signup_submitted'),
  ('account.approved'),
  ('account.rejected'),
  ('invitation.created'),
  ('invitation.revoked'),
  ('invitation.accepted'),
  ('role.assigned'),
  ('role.removed'),
  ('special_assignment.created'),
  ('special_assignment.revoked'),
  ('mapping.created'),
  ('mapping.updated'),
  ('mapping.deleted'),
  ('chapter.created'),
  ('chapter.updated'),
  ('notification.broadcast'),
  ('sync.started'),
  ('sync.completed'),
  ('sync.exception_resolved'),
  ('sync.exception_ignored'),
  ('translation.updated'),
  ('translation.reviewed'),
  ('demo.role_switched'),
  ('demo.data_reset'),
  ('member.private_viewed'),
  ('member.phone_changed'),
  ('member.email_changed')
on conflict do nothing;

-- ---------------------------------------------------------------------------------------------
-- Seed gate: true only if the env=test settings row exists AND the GUC dm.seeding is 'on'.
-- ONLY internal.require_audit() consults it; every other trigger and FK keeps running in seeds.
-- ---------------------------------------------------------------------------------------------
create function internal.is_seeding() returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (select 1 from internal.settings s where s.key = 'env' and s.value = 'test')
     and coalesce(pg_catalog.current_setting('dm.seeding', true), '') = 'on';
end $$;

-- ---------------------------------------------------------------------------------------------
-- audit_log
-- ---------------------------------------------------------------------------------------------
create table public.audit_log (
  seq             bigint primary key,
  at              timestamptz not null default internal.now(),
  txid            bigint not null default txid_current(),
  actor_id        uuid,
  actor_role      text,
  actor_scope     text,
  action          text not null references app.audit_actions (code),
  entity_type     text not null,
  entity_id       text,
  chapter_id      uuid references public.chapters (id) on delete restrict,
  subject_user_id uuid,
  summary         jsonb not null,
  metadata        jsonb not null default '{}',
  request_id      uuid,
  prev_hash       bytea not null,
  row_hash        bytea not null
);
create unique index audit_log_actor_request on public.audit_log (actor_id, request_id) where request_id is not null;
create index audit_log_txid_idx on public.audit_log (txid);
create index audit_log_chapter_idx on public.audit_log (chapter_id);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id);
create index audit_log_subject_idx on public.audit_log (subject_user_id);
create index audit_log_actor_idx on public.audit_log (actor_id);
create index audit_log_action_idx on public.audit_log (action);
comment on table public.audit_log is 'PII: append-only hash-chained audit trail. Written only by internal.audit_append; read only through comms-audit RPCs.';
alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;
revoke all on public.audit_log from public, anon, authenticated, service_role;

create function internal.audit_log_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
end $$;

create trigger audit_log_no_update_delete before update or delete on public.audit_log
  for each row execute function internal.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function internal.audit_log_immutable();

-- Canonical text hashed into the chain: a fixed key list, deterministic jsonb text.
create function internal.audit_canonical(p_row public.audit_log) returns text
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'seq', p_row.seq, 'at', internal.iso(p_row.at), 'txid', p_row.txid,
    'actor_id', p_row.actor_id, 'actor_role', p_row.actor_role, 'actor_scope', p_row.actor_scope,
    'action', p_row.action, 'entity_type', p_row.entity_type, 'entity_id', p_row.entity_id,
    'chapter_id', p_row.chapter_id, 'subject_user_id', p_row.subject_user_id,
    'summary', p_row.summary, 'metadata', p_row.metadata, 'request_id', p_row.request_id)::text
$$;

-- Replay detection for audited RPCs: true when (actor, request id) already produced the same action
-- (the RPC then runs identity, load and authorize, writes nothing and returns a freshly built DTO).
-- The same actor reusing the id for another action raises PT409 requestIdReused; another actor's
-- use of the same id is an independent request.
create function internal.audit_replay(p_actor uuid, p_request_id uuid, p_action text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_action text;
begin
  if p_request_id is null or p_actor is null then
    return false;
  end if;
  select a.action into v_action from public.audit_log a where a.actor_id = p_actor and a.request_id = p_request_id;
  if not found then
    return false;
  end if;
  if v_action = p_action then
    return true;
  end if;
  perform internal.raise_conflict('dbCore.errors.requestIdReused');
  return false;
end $$;

-- The single writer. Serializes every audited transaction (advisory lock), so bulk writers (sync,
-- imports) must batch many changes into few transactions.
create function internal.audit_append(
  p_action text, p_entity_type text, p_entity_id text, p_chapter uuid, p_subject uuid,
  p_summary_key text, p_params jsonb default '{}', p_metadata jsonb default '{}',
  p_actor uuid default null, p_system boolean default false, p_request_id uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid;
  v_at timestamptz := internal.now();
  v_prev bytea;
  v_seq bigint;
  v_row public.audit_log;
begin
  if not exists (select 1 from app.audit_actions a where a.code = p_action) then
    raise exception using errcode = 'PT422', message = 'dbCore.errors.unknownAuditAction', detail = p_action;
  end if;
  if p_system then
    v_actor := null;
  else
    v_actor := coalesce(p_actor, (select auth.uid()));
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('audit_log'));
  select l.seq, l.row_hash into v_seq, v_prev from public.audit_log l order by l.seq desc limit 1;
  v_seq := coalesce(v_seq, 0) + 1;
  v_prev := coalesce(v_prev, '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea);
  v_row := row(v_seq, v_at, txid_current(), v_actor,
               case when p_system then 'system' else internal.primary_role(v_actor, v_at) end,
               case when p_system then 'system' else internal.broadest_scope(v_actor, v_at) end,
               p_action, p_entity_type, p_entity_id, p_chapter, p_subject,
               pg_catalog.jsonb_build_object('kind', 'key', 'key', p_summary_key, 'params', coalesce(p_params, '{}'::jsonb)),
               coalesce(p_metadata, '{}'::jsonb), p_request_id, v_prev, null)::public.audit_log;
  v_row.row_hash := sha256(v_prev || pg_catalog.convert_to(internal.audit_canonical(v_row), 'utf8'));
  insert into public.audit_log select v_row.*;
  return v_seq;
end $$;

-- Re-walks the chain: genesis prev_hash, contiguous seq, every row hash. Returns the first bad seq.
create function internal.audit_verify() returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.audit_log;
  v_expect_seq bigint := 1;
  v_prev bytea := '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea;
begin
  for r in select * from public.audit_log order by seq loop
    if r.seq <> v_expect_seq or r.prev_hash <> v_prev
       or r.row_hash <> sha256(r.prev_hash || pg_catalog.convert_to(internal.audit_canonical(r), 'utf8')) then
      return r.seq;
    end if;
    v_prev := r.row_hash;
    v_expect_seq := v_expect_seq + 1;
  end loop;
  return null;
end $$;

-- Latest {seq, row_hash} for the external checkpoint job (M4).
create function internal.audit_head() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('seq', l.seq, 'row_hash', pg_catalog.encode(l.row_hash, 'hex'))
    from public.audit_log l order by l.seq desc limit 1
$$;

-- ---------------------------------------------------------------------------------------------
-- Commit-time guard: a registered table cannot be written without an audit row of the same
-- transaction (txid), the registered entity type, an allowed action (exact equality) and a key that
-- matches the row. Seeds are exempt through the seed gate. DELETE is not guarded: hard deletes are
-- blocked by their own triggers (erase_pending_member is the only path).
-- ---------------------------------------------------------------------------------------------
create table internal.require_audit_registry (
  table_name      regclass primary key,
  entity_type     text not null,
  key_column      text not null,
  allowed_actions text[] not null check (cardinality(allowed_actions) > 0)
);
revoke all on internal.require_audit_registry from public, anon, authenticated, service_role;

create function internal.require_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r internal.require_audit_registry%rowtype;
  v_key text;
begin
  if internal.is_seeding() then
    return null;
  end if;
  -- Maintenance updates of denormalized columns need no audit row of their own.
  if tg_op = 'UPDATE'
     and (pg_catalog.to_jsonb(new) - 'updated_at' - 'member_chapter_id' - 'child_chapter_id')
       = (pg_catalog.to_jsonb(old) - 'updated_at' - 'member_chapter_id' - 'child_chapter_id') then
    return null;
  end if;
  select * into r from internal.require_audit_registry g where g.table_name = tg_relid;
  if not found then
    return null;
  end if;
  v_key := pg_catalog.to_jsonb(new) ->> r.key_column;
  if not exists (
    select 1 from public.audit_log a
     where a.txid = txid_current()
       and a.entity_type = r.entity_type
       and a.action = any (r.allowed_actions)
       and (a.entity_id = v_key or a.subject_user_id::text = v_key)) then
    raise exception using errcode = 'P0001', message = 'audit_missing', detail = tg_table_name::text, hint = v_key;
  end if;
  return null;
end $$;

create function internal.register_require_audit(
  p_table regclass, p_entity_type text, p_key_column text, p_allowed_actions text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  insert into internal.require_audit_registry (table_name, entity_type, key_column, allowed_actions)
  values (p_table, p_entity_type, p_key_column, p_allowed_actions)
  on conflict (table_name) do update
     set entity_type = excluded.entity_type, key_column = excluded.key_column, allowed_actions = excluded.allowed_actions;
  if not exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = p_table and t.tgname = 'require_audit') then
    execute format('create constraint trigger require_audit after insert or update on %s deferrable initially deferred for each row execute function internal.require_audit()', p_table);
  end if;
end $$;

revoke all on function internal.audit_log_immutable(), internal.audit_canonical(public.audit_log),
  internal.audit_replay(uuid, uuid, text),
  internal.audit_append(text, text, text, uuid, uuid, text, jsonb, jsonb, uuid, boolean, uuid),
  internal.audit_verify(), internal.audit_head(), internal.require_audit(), internal.is_seeding(),
  internal.register_require_audit(regclass, text, text, text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Guarded tables of the foundation (exact action lists; no wildcards).
-- ---------------------------------------------------------------------------------------------
select internal.register_require_audit('public.role_assignments', 'role_assignment', 'user_id',
  array['role.assigned', 'role.removed']);
select internal.register_require_audit('public.special_assignments', 'special_assignment', 'user_id',
  array['special_assignment.created', 'special_assignment.revoked']);
select internal.register_require_audit('public.position_role_mappings', 'position_mapping', 'id',
  array['mapping.created', 'mapping.updated', 'mapping.deleted']);
select internal.register_require_audit('public.members', 'member', 'user_id',
  array['member.status_changed', 'member.profile_updated', 'member.phone_changed', 'member.email_changed',
        'member.consent_changed', 'account.signup_submitted', 'account.approved', 'account.rejected',
        'invitation.accepted']);
select internal.register_require_audit('public.member_private', 'member', 'user_id',
  array['account.signup_submitted', 'account.approved', 'account.rejected', 'member.phone_changed', 'member.email_changed']);
select internal.register_require_audit('public.member_consents', 'member', 'user_id',
  array['member.consent_changed', 'account.signup_submitted', 'account.approved', 'account.rejected', 'member.status_changed']);
select internal.register_require_audit('public.parent_child_links', 'member', 'parent_id',
  array['account.approved', 'invitation.accepted']);
select internal.register_require_audit('public.chapters', 'chapter', 'id',
  array['chapter.created', 'chapter.updated']);
select internal.register_require_audit('public.chapter_details', 'chapter', 'chapter_id',
  array['chapter.created', 'chapter.updated']);
