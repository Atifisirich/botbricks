-- Outbound webhook delivery queue/log (durable retries) and per-API-key rate limiting. Additive only.
-- Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside the dedicated `botbricks` schema.

create table webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  webhook_id uuid not null references webhooks on delete cascade,
  event text not null,
  event_id text not null,                       -- e.g. the conversation / campaign id: one delivery per (webhook, event, subject)
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','delivered','failed')),   -- failed = retries exhausted
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_status_code int,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (webhook_id, event, event_id)
);
create index webhook_deliveries_due on webhook_deliveries (status, next_attempt_at) where status = 'pending';
create index webhook_deliveries_tenant on webhook_deliveries (tenant_id, created_at desc);

-- Tenant admins read their own delivery log; only the service role writes.
alter table webhook_deliveries enable row level security;
create policy admin_read on webhook_deliveries for select using (has_role(tenant_id, '{tenant_admin}') or is_platform_admin());
create policy platform_write on webhook_deliveries for all using (is_platform_admin()) with check (is_platform_admin());

-- Fixed-window request counter per API key (service role only: RLS on, no policies).
create table api_rate_limits (
  tenant_id uuid not null references tenants on delete cascade,
  key_id uuid not null references api_keys on delete cascade,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key_id, window_start)
);
alter table api_rate_limits enable row level security;
