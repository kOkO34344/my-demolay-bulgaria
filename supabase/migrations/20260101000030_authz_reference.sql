-- Authz reference tables. Created EMPTY: only the generated migration (…000900_authz_reference_*.sql,
-- emitted by supabase/tools/gen-db.ts from the TypeScript source of truth) fills them.
-- No grants to authenticated or anon; SECURITY DEFINER helpers read them as the owner.

create table app.permissions (
  code           text primary key,
  grp            text not null,
  scope_levels   text[] not null,
  planned_phase  int check (planned_phase in (1, 2, 3))
);

create table app.roles (
  code                 text primary key,
  level                text not null check (level in ('national', 'chapter')),
  rank                 int not null,
  allowed_scope_levels text[] not null,
  default_scope_level  text not null check (default_scope_level in ('self', 'chapter', 'multi_chapter', 'national', 'system'))
);

create table app.role_grants (
  role          text not null references app.roles (code),
  permission    text not null references app.permissions (code),
  scope_level   text not null check (scope_level in ('self', 'chapter', 'multi_chapter', 'national', 'system')),
  national_only boolean not null default false,
  linked        boolean not null default false,
  primary key (role, permission)
);
create index role_grants_permission_idx on app.role_grants (permission);

create table app.member_type_grants (
  member_type text not null check (member_type in ('active', 'senior', 'advisor', 'parent')),
  permission  text not null references app.permissions (code),
  scope_level text not null check (scope_level in ('self', 'chapter', 'multi_chapter', 'national', 'system')),
  linked      boolean not null default false,
  primary key (member_type, permission)
);
create index member_type_grants_permission_idx on app.member_type_grants (permission);

create table app.authz_meta (
  key   text primary key,
  value text not null
);

create table app.limits (
  key   text primary key,
  value int not null
);

create table app.special_assignable_permissions (
  permission text primary key references app.permissions (code)
);

do $$
declare
  t text;
begin
  foreach t in array array['permissions', 'roles', 'role_grants', 'member_type_grants', 'authz_meta', 'limits', 'special_assignable_permissions'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on app.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
