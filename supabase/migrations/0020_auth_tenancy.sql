-- Auth + tenancy slice: team invitations. Identity itself lives in Supabase auth.users (shared project); BotBricks only
-- ever writes its own tables (profiles, memberships, ...). Invite tokens are stored as sha256 hashes, never in plaintext.
create table invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  email text not null check (email = lower(email)),
  role member_role not null,
  branch_ids uuid[] not null default '{}',
  token_hash text not null unique,
  invited_by uuid,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid,
  created_at timestamptz not null default now()
);
-- one open invite per email per tenant
create unique index invitations_open_email on invitations (tenant_id, email) where accepted_at is null;
alter table invitations enable row level security;
create policy inv_admin on invitations for all
  using (has_role(tenant_id,'{tenant_admin}') or is_platform_admin())
  with check (has_role(tenant_id,'{tenant_admin}') or is_platform_admin());
