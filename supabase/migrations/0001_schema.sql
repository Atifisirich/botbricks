-- BotBricks core schema. Multi-tenant: every tenant table carries tenant_id and has RLS (see 0002).
create extension if not exists pgcrypto;

create type member_role as enum ('tenant_admin','agent_manager','viewer');
create type agent_status as enum ('draft','active','paused','archived');
create type conv_status as enum ('queued','in_progress','completed','failed','no_answer','busy','voicemail');
create type campaign_status as enum ('draft','scheduled','running','paused','completed','stopped');
create type usage_unit as enum ('minute','conversation','message');

-- ---------- platform-level ----------
create table platform_admins (user_id uuid primary key);
create table business_categories (
  id uuid primary key default gen_random_uuid(), slug text unique not null, name text not null,
  sort_order int not null default 0, hidden boolean not null default false,
  default_dashboard jsonb not null default '[]', default_fields jsonb not null default '[]');
create table products (   -- calling, whatsapp, gbp, workflows, ...
  id uuid primary key default gen_random_uuid(), slug text unique not null, name text not null,
  usage_unit usage_unit not null default 'minute', launched boolean not null default false, sort_order int not null default 0);
create table packs (
  id uuid primary key default gen_random_uuid(), product_id uuid not null references products,
  slug text not null, name text not null, price_paise bigint not null, max_active_agents int not null,
  max_users int not null, max_concurrent int not null, bundled_units numeric not null default 0,
  is_custom boolean not null default false, active boolean not null default true, unique(product_id, slug));
create table pack_addons (id uuid primary key default gen_random_uuid(), product_id uuid not null references products,
  name text not null, extra_agents int not null default 1, price_paise bigint not null);
create table bundles (id uuid primary key default gen_random_uuid(), name text not null, discount_pct numeric not null default 0, pack_ids uuid[] not null default '{}');
create table provider_configs (  -- platform-owned; API keys live in env/secret store, never here
  id uuid primary key default gen_random_uuid(), provider text unique not null, cost_per_unit_paise bigint not null default 0,
  global_concurrency int not null default 20, settings jsonb not null default '{}', enabled boolean not null default true);
create table dnc_entries (id uuid primary key default gen_random_uuid(), tenant_id uuid, phone text not null, reason text,
  created_at timestamptz not null default now()); -- tenant_id null => global
create unique index dnc_unique on dnc_entries (coalesce(tenant_id,'00000000-0000-0000-0000-000000000000'::uuid), phone);

-- ---------- tenants ----------
create table tenants (
  id uuid primary key default gen_random_uuid(), name text not null, category_id uuid references business_categories,
  status text not null default 'active' check (status in ('active','suspended','expired')),
  gstin text, state_code text, address text, billing_email text, retention_days int, exports_enabled boolean not null default true,
  created_at timestamptz not null default now());
create table branches (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  name text not null, city text, lat numeric, lng numeric);
create table profiles (user_id uuid primary key, full_name text, email text);
create table memberships (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  user_id uuid not null, role member_role not null, branch_ids uuid[] not null default '{}', unique(tenant_id,user_id));

-- ---------- subscriptions, billing ----------
create table tenant_subscriptions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  product_id uuid not null references products, pack_id uuid not null references packs, extra_agents int not null default 0,
  starts_at timestamptz not null, ends_at timestamptz not null, auto_renew boolean not null default false, status text not null default 'active');
create table entitlements (tenant_id uuid not null references tenants on delete cascade, product_id uuid not null references products,
  max_active_agents int not null, max_users int not null, max_concurrent int not null, bundled_remaining numeric not null default 0,
  expires_at timestamptz, primary key (tenant_id, product_id));
create table rate_cards (id uuid primary key default gen_random_uuid(), tenant_id uuid references tenants on delete cascade,
  pack_id uuid references packs, product_id uuid not null references products, rate_paise bigint not null, floor_paise bigint not null default 500,
  pulse_seconds int not null default 60, charge_unanswered boolean not null default false);
create table wallets (tenant_id uuid primary key references tenants on delete cascade, balance_paise bigint not null default 0,
  credit_limit_paise bigint not null default 0, low_threshold_paise bigint not null default 50000);
create table wallet_transactions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  amount_paise bigint not null, kind text not null check (kind in ('topup','usage','refund','adjustment')),
  ref_type text, ref_id text, balance_after_paise bigint, created_at timestamptz not null default now(),
  unique (kind, ref_type, ref_id));   -- idempotency for usage / webhook credits
create table invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  fy text not null, seq int not null, number text not null unique, taxable_paise bigint not null, cgst_paise bigint not null default 0,
  sgst_paise bigint not null default 0, igst_paise bigint not null default 0, total_paise bigint not null, hsn_sac text,
  description text, issued_at timestamptz not null default now(), pdf_path text, unique (fy, seq));
create table usage_records (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  product_id uuid not null references products, conversation_id uuid, unit usage_unit not null,
  raw_seconds int not null default 0, billed_units numeric not null default 0, bundled_used numeric not null default 0,
  amount_paise bigint not null default 0, provider_cost_paise bigint not null default 0, provider text, created_at timestamptz not null default now(),
  unique (conversation_id, product_id));

-- ---------- agents (channel-agnostic) ----------
create table templates (id uuid primary key default gen_random_uuid(), category_id uuid references business_categories,
  product_id uuid references products, name text not null, description text, spec jsonb not null, sort_order int not null default 0, hidden boolean not null default false);
create table agents (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  product_id uuid not null references products, branch_id uuid references branches, name text not null, description text,
  status agent_status not null default 'draft', current_version int not null default 1, template_id uuid references templates,
  created_by uuid, created_at timestamptz not null default now());
create table agent_versions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  agent_id uuid not null references agents on delete cascade, version int not null,
  config jsonb not null, -- voice, languages, opening_line, instructions, outcomes, transfer, voicemail, max_duration
  created_at timestamptz not null default now(), created_by uuid, unique (agent_id, version));
create table collect_fields (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  agent_id uuid not null references agents on delete cascade, key text not null check (key ~ '^[a-z_][a-z0-9_]{0,63}$'),
  label text not null, type text not null check (type in ('yes_no','choice','date','number','rating','text')),
  options jsonb, required boolean not null default false, sort_order int not null default 0, unique (agent_id,key));
create table knowledge_docs (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  agent_id uuid references agents on delete cascade, title text not null, content text not null, source text, created_at timestamptz not null default now());
create table channels (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  product_id uuid not null references products, provider text not null, config jsonb not null default '{}');
create table voices (id uuid primary key default gen_random_uuid(), provider text not null, provider_voice_id text not null, name text not null,
  languages text[] not null default '{}', sample_url text, unique (provider, provider_voice_id));
create table phone_numbers (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  e164 text not null unique, provider text not null, agent_id uuid references agents on delete set null, direction text not null default 'both');

-- ---------- contacts / campaigns ----------
create table contact_lists (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  branch_id uuid references branches, name text not null, tags text[] not null default '{}', created_at timestamptz not null default now());
create table contacts (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  list_id uuid not null references contact_lists on delete cascade, name text not null, phone text not null check (phone ~ '^\+91[6-9][0-9]{9}$'),
  custom jsonb not null default '{}', tags text[] not null default '{}', created_at timestamptz not null default now(), unique (list_id, phone));
create table campaigns (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  agent_id uuid not null references agents, agent_version int not null, list_id uuid not null references contact_lists, branch_id uuid references branches,
  name text not null, status campaign_status not null default 'draft', window_start int not null default 9, window_end int not null default 21,
  days int[] not null default '{1,2,3,4,5,6}', starts_on date, ends_on date, max_attempts int not null default 2, retry_gap_minutes int not null default 120,
  retry_outcomes text[] not null default '{no_answer,busy}', concurrency int not null default 2, created_at timestamptz not null default now(),
  check (window_start >= 9 and window_end <= 21 and window_start < window_end));
create table campaign_contacts (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  campaign_id uuid not null references campaigns on delete cascade, contact_id uuid not null references contacts, status text not null default 'pending',
  attempts int not null default 0, next_attempt_at timestamptz, last_outcome text, locked_until timestamptz, unique (campaign_id, contact_id));
create index on campaign_contacts (campaign_id, status, next_attempt_at);

-- ---------- conversations (common model for all channels) ----------
create table conversations (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  product_id uuid not null references products, channel text not null, agent_id uuid not null references agents, agent_version int not null,
  campaign_id uuid references campaigns, campaign_contact_id uuid references campaign_contacts, contact_id uuid references contacts, branch_id uuid references branches,
  direction text not null default 'outbound', provider text, provider_ref text, status conv_status not null default 'queued',
  outcome text, sentiment numeric, summary text, duration_sec int, recording_path text, started_at timestamptz, ended_at timestamptz,
  processed_at timestamptz, created_at timestamptz not null default now(), unique (provider, provider_ref));
create index on conversations (tenant_id, created_at desc);
create table conversation_events (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  conversation_id uuid not null references conversations on delete cascade, type text not null, payload jsonb not null default '{}',
  provider_event_id text, created_at timestamptz not null default now(), unique (conversation_id, provider_event_id));
create table transcripts (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  conversation_id uuid not null unique references conversations on delete cascade, turns jsonb not null default '[]');
create table extracted_results (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  conversation_id uuid not null unique references conversations on delete cascade, agent_id uuid not null references agents, "values" jsonb not null default '{}',
  actioned boolean not null default false, assigned_to uuid, notes text);

-- ---------- dashboards ----------
create table dashboards (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  agent_id uuid references agents on delete cascade, branch_id uuid references branches, name text not null, is_home boolean not null default false,
  shared boolean not null default false, share_token text unique, owner_id uuid, created_at timestamptz not null default now());
create table dashboard_widgets (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  dashboard_id uuid not null references dashboards on delete cascade, config jsonb not null, layout jsonb not null);
create table saved_views (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  dashboard_id uuid references dashboards on delete cascade, name text not null, role_default member_role, state jsonb not null default '{}');
create table scheduled_reports (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  dashboard_id uuid not null references dashboards on delete cascade, cadence text not null check (cadence in ('daily','weekly')),
  recipients uuid[] not null default '{}', last_sent_at timestamptz);

-- ---------- workflows (schema now, builder later) ----------
create table workflows (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade, name text not null,
  enabled boolean not null default false, current_version int not null default 1);
create table workflow_versions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  workflow_id uuid not null references workflows on delete cascade, version int not null, definition jsonb not null, unique (workflow_id, version));
create table workflow_runs (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  workflow_id uuid not null references workflows on delete cascade, version int not null, status text not null default 'pending', state jsonb not null default '{}', created_at timestamptz not null default now());

-- ---------- integrations / audit ----------
create table webhooks (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  url text not null, secret text not null, events text[] not null default '{conversation.completed}', enabled boolean not null default true);
create table api_keys (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  name text not null, key_hash text not null unique, prefix text not null, created_by uuid, revoked_at timestamptz, created_at timestamptz not null default now());
create table audit_logs (id uuid primary key default gen_random_uuid(), tenant_id uuid, actor_id uuid, impersonating_admin_id uuid,
  action text not null, target_type text, target_id text, meta jsonb not null default '{}', created_at timestamptz not null default now());
create index on audit_logs (tenant_id, created_at desc);

-- audit logs are append-only
create function audit_immutable() returns trigger language plpgsql as $$ begin raise exception 'audit_logs is append-only'; end $$;
create trigger audit_no_update before update or delete on audit_logs for each row execute function audit_immutable();
