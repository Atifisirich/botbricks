-- "Notify me" interest capture for products that are architecture-ready but not launched (WhatsApp, GBP, Workflows).
-- Additive and tenant-scoped. One row per (tenant, user, product); re-submitting just updates the note.
create table product_interest (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  user_id uuid not null,
  product_slug text not null check (product_slug ~ '^[a-z0-9_]{2,40}$'),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (tenant_id, user_id, product_slug)
);
create index on product_interest (product_slug, created_at desc);

alter table product_interest enable row level security;
-- Members see their tenant's interest rows; platform admins see everything (demand signal for roadmap).
create policy interest_read on product_interest for select using (is_member(tenant_id) or is_platform_admin());
-- A member may register / change / withdraw only their own interest, only inside a tenant they belong to.
create policy interest_write on product_interest for all
  using (user_id = auth.uid() and is_member(tenant_id))
  with check (user_id = auth.uid() and is_member(tenant_id));
