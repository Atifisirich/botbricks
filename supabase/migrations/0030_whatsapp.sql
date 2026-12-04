-- WhatsApp Agents (additive). Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside the `botbricks` schema,
-- exactly like 0004/0020/0021/0022. Nothing here touches `public`.
--
-- Model:
--   * A tenant's WhatsApp number is a row in the existing `channels` table (product 'whatsapp', provider 'whatsapp_cloud' or
--     'whatsapp_mock', config {phone_number_id, waba_id, display_number, agent_id}). No secret is ever stored in `channels`.
--   * Optional per-tenant access token: `whatsapp_credentials` (tenant_admin only, like webhooks/api_keys). Otherwise the
--     platform token from env WHATSAPP_ACCESS_TOKEN is used.
--   * Each chat session is a normal `conversations` row (channel 'whatsapp'); every message is a `conversation_events` row,
--     so results, dashboards, exports and outbound webhooks work unchanged.
--   * `whatsapp_threads` keeps per-contact state across sessions: 24-hour service window, open session, human handover.

-- ---------- connections live in channels: one tenant per phone_number_id ----------
create unique index if not exists channels_whatsapp_phone_number_id on channels ((config->>'phone_number_id'))
  where provider in ('whatsapp_cloud','whatsapp_mock');

-- ---------- per-tenant access token (optional; secret-ish: tenant_admin only) ----------
create table whatsapp_credentials (
  channel_id uuid primary key references channels on delete cascade,
  tenant_id uuid not null references tenants on delete cascade,
  access_token text not null check (char_length(access_token) between 20 and 1024),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table whatsapp_credentials enable row level security;
create policy admin_all on whatsapp_credentials for all
  using (has_role(tenant_id, '{tenant_admin}') or is_platform_admin())
  with check (has_role(tenant_id, '{tenant_admin}') or is_platform_admin());

-- ---------- approved message templates (synced from Meta or entered by hand) ----------
create table whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  channel_id uuid not null references channels on delete cascade,
  name text not null check (name ~ '^[a-z0-9_]{1,512}$'),
  language text not null check (language ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  category text,
  status text not null default 'APPROVED',   -- Meta: APPROVED | PENDING | REJECTED | PAUSED | DISABLED
  body text not null default '',
  variable_count int not null default 0 check (variable_count between 0 and 20),
  source text not null default 'manual' check (source in ('manual','synced')),
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (channel_id, name, language)
);
create index whatsapp_templates_tenant on whatsapp_templates (tenant_id, name);
alter table whatsapp_templates enable row level security;
create policy member_read on whatsapp_templates for select using (is_member(tenant_id) or is_platform_admin());
create policy manager_write on whatsapp_templates for all
  using (has_role(tenant_id, '{tenant_admin,agent_manager}') or is_platform_admin())
  with check (has_role(tenant_id, '{tenant_admin,agent_manager}') or is_platform_admin());

-- ---------- agents switched on for the WhatsApp channel ----------
create table whatsapp_agents (
  agent_id uuid primary key references agents on delete cascade,
  tenant_id uuid not null references tenants on delete cascade,
  enabled boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create index whatsapp_agents_tenant on whatsapp_agents (tenant_id);
alter table whatsapp_agents enable row level security;
create policy member_read on whatsapp_agents for select using (is_member(tenant_id) or is_platform_admin());
create policy manager_write on whatsapp_agents for all
  using (has_role(tenant_id, '{tenant_admin,agent_manager}') or is_platform_admin())
  with check (has_role(tenant_id, '{tenant_admin,agent_manager}') or is_platform_admin());

-- ---------- per-contact thread state ----------
create table whatsapp_threads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  channel_id uuid not null references channels on delete cascade,
  contact_phone text not null check (contact_phone ~ '^\+[1-9][0-9]{6,14}$'),
  contact_id uuid references contacts on delete set null,
  profile_name text,
  last_inbound_at timestamptz,                -- 24-hour customer-service window starts here
  last_activity_at timestamptz not null default now(),
  open_conversation_id uuid references conversations on delete set null,
  handover text not null default 'agent' check (handover in ('agent','human','requested')),
  handover_by uuid,
  handover_at timestamptz,
  created_at timestamptz not null default now(),
  unique (channel_id, contact_phone)
);
create index whatsapp_threads_tenant on whatsapp_threads (tenant_id, last_activity_at desc);
alter table whatsapp_threads enable row level security;
create policy member_read on whatsapp_threads for select using (is_member(tenant_id) or is_platform_admin());
create policy manager_write on whatsapp_threads for all
  using (has_role(tenant_id, '{tenant_admin,agent_manager}') or is_platform_admin())
  with check (has_role(tenant_id, '{tenant_admin,agent_manager}') or is_platform_admin());

-- ---------- which thread each WhatsApp conversation (session) belongs to ----------
create table whatsapp_sessions (
  conversation_id uuid primary key references conversations on delete cascade,
  tenant_id uuid not null references tenants on delete cascade,
  thread_id uuid not null references whatsapp_threads on delete cascade
);
create index whatsapp_sessions_thread on whatsapp_sessions (thread_id);
alter table whatsapp_sessions enable row level security;
create policy member_read on whatsapp_sessions for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on whatsapp_sessions for all using (is_platform_admin()) with check (is_platform_admin());

-- ---------- exactly-once inbound processing across sessions (Meta retries webhooks) ----------
create table whatsapp_message_ids (
  wamid text primary key,
  tenant_id uuid not null references tenants on delete cascade,
  conversation_id uuid references conversations on delete cascade,
  created_at timestamptz not null default now()
);
create index whatsapp_message_ids_tenant on whatsapp_message_ids (tenant_id, created_at);
alter table whatsapp_message_ids enable row level security;
create policy member_read on whatsapp_message_ids for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on whatsapp_message_ids for all using (is_platform_admin()) with check (is_platform_admin());

-- ---------- campaigns: reuse the campaigns table, marked by channel ----------
alter table campaigns add column channel text not null default 'voice' check (channel in ('voice','whatsapp'));
create table whatsapp_campaigns (
  campaign_id uuid primary key references campaigns on delete cascade,
  tenant_id uuid not null references tenants on delete cascade,
  template_id uuid not null references whatsapp_templates,
  variables jsonb not null default '[]',      -- ordered list: "contact_name", "custom:<key>" or "text:<literal>" for {{1}}, {{2}}, ...
  created_at timestamptz not null default now()
);
alter table whatsapp_campaigns enable row level security;
create policy member_read on whatsapp_campaigns for select using (is_member(tenant_id) or is_platform_admin());
create policy manager_write on whatsapp_campaigns for all
  using (has_role(tenant_id, '{tenant_admin,agent_manager}') or is_platform_admin())
  with check (has_role(tenant_id, '{tenant_admin,agent_manager}') or is_platform_admin());

-- ---------- billing: optional per-template-message charge on top of the per-conversation rate ----------
alter table rate_cards add column if not exists message_rate_paise bigint not null default 0 check (message_rate_paise >= 0);

-- PLACEHOLDER platform rate card for WhatsApp (tenant_id null = platform default). NOT a real price: the owner sets it in
-- Admin -> Packs and prices. rate_paise = per conversation (one 30-minute session), message_rate_paise = per template message sent.
insert into rate_cards(tenant_id, pack_id, product_id, rate_paise, floor_paise, pulse_seconds, charge_unanswered, message_rate_paise)
select null, null, p.id, 100, 100, 60, false, 100 from products p
where p.slug = 'whatsapp' and not exists (select 1 from rate_cards r where r.product_id = p.id and r.tenant_id is null and r.pack_id is null);
