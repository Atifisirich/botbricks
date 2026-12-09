-- Agents, workflows and dashboards are built by the platform team. A business asks for what it needs, approves what will
-- contact people, then uses it. Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside `botbricks`.

-- Teammates who may build for any business, by confirmed sign-in email. Money and platform settings stay with platform_admins.
create table team_members (email text primary key check (email = lower(email)), added_by uuid, created_at timestamptz not null default now());
alter table team_members enable row level security;
create policy platform_only on team_members for all using (is_platform_admin()) with check (is_platform_admin());

-- The version real calls and chats use. Null = the latest saved one (agents switched on before approvals existed).
alter table agents add column live_version int;
update agents set live_version = current_version where status in ('active', 'paused');

create table reviews (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  agent_id uuid references agents on delete cascade, workflow_id uuid references workflows on delete cascade, version int not null,
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'changes', 'replaced', 'live')),
  team_note text, customer_note text, sent_by uuid, sent_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, by_team boolean not null default false,
  check ((agent_id is null) <> (workflow_id is null)));
create index reviews_tenant on reviews (tenant_id, status);
alter table reviews enable row level security;
create policy member_read on reviews for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on reviews for all using (is_platform_admin()) with check (is_platform_admin());

-- Workflows switched on before approvals existed count as approved.
insert into reviews(tenant_id, workflow_id, version, status, by_team, decided_at)
  select tenant_id, id, current_version, 'live', true, now() from workflows where enabled and current_version > 0;

create table build_requests (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  kind text not null check (kind in ('calls', 'whatsapp', 'workflow', 'dashboard', 'change')), goal text not null, phone text,
  status text not null default 'new' check (status in ('new', 'building', 'done', 'closed')),
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index build_requests_tenant on build_requests (tenant_id, created_at desc);
alter table build_requests enable row level security;
create policy member_read on build_requests for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on build_requests for all using (is_platform_admin()) with check (is_platform_admin());
