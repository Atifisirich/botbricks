-- Billing slice: payments (Razorpay orders), gap-free invoice numbering per FY, platform settings, reminders.
-- Money in integer paise. Written by service role (webhooks / server actions) only; tenants read their own rows.

-- ---------- platform settings (seller details etc.; editable by super admin, no secrets) ----------
create table platform_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
insert into platform_settings(key, value) values
 ('billing', jsonb_build_object(
    'business_name', 'BotBricks', 'address', '', 'gstin', '', 'state_code', '36', 'state_name', 'Telangana',
    'sac_code', '998314', 'gst_rate_pct', 18, 'grace_days', 15, 'reminder_days', jsonb_build_array(30,15,7),
    'topup_min_paise', 10000, 'topup_max_paise', 10000000, 'topup_presets_paise', jsonb_build_array(50000,100000,250000,500000),
    'support_email', ''))
 on conflict (key) do nothing;

-- ---------- invoice numbering: one counter row per FY, locked by upsert => sequential, no gaps/dupes ----------
create table invoice_counters (fy text primary key, last_seq int not null default 0);
create function next_invoice_seq(p_fy text) returns int language plpgsql as $$
declare s int;
begin
  -- The ON CONFLICT update takes a row lock held until the caller's transaction ends, so numbering is serialised
  -- and a rolled-back invoice also rolls back its number (no gaps).
  insert into invoice_counters(fy, last_seq) values (p_fy, 1)
    on conflict (fy) do update set last_seq = invoice_counters.last_seq + 1
    returning last_seq into s;
  return s;
end $$;

alter table invoices
  add column kind text not null default 'topup' check (kind in ('topup','pack','upgrade','renewal','other')),
  add column product_id uuid references products,
  add column payment_id uuid,
  add column gst_mode text not null default 'excluded' check (gst_mode in ('excluded','included')),
  add column buyer jsonb not null default '{}',
  add column seller jsonb not null default '{}',
  add column lines jsonb not null default '[]';

-- ---------- payments: one row per Razorpay order ----------
create table payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  provider text not null default 'razorpay',
  provider_order_id text not null unique,
  provider_payment_id text unique,
  purpose text not null check (purpose in ('topup','pack','upgrade','renewal')),
  product_id uuid references products,
  pack_id uuid references packs,
  extra_agents int not null default 0,
  from_pack_id uuid references packs,
  base_paise bigint not null,          -- taxable value (wallet credit for top-ups, pack price for packs)
  gst_paise bigint not null default 0,
  total_paise bigint not null,         -- what Razorpay charges
  status text not null default 'created' check (status in ('created','paid','failed')),
  extra_payment_ids text[] not null default '{}',  -- duplicate payments on a settled order = money to refund
  invoice_id uuid,
  requested_by uuid,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index on payments (tenant_id, created_at desc);
create index on payments (status, paid_at);

-- ---------- subscriptions: scheduled downgrade at renewal ----------
alter table tenant_subscriptions
  add column pending_pack_id uuid references packs,
  add column pending_extra_agents int;
create index on tenant_subscriptions (tenant_id, product_id, ends_at desc);

-- which term the entitlement was last synced from (bundled minutes reset when a new term begins)
alter table entitlements add column subscription_id uuid;

-- ---------- reminders / alerts (job dedupe) ----------
create table renewal_reminders (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  subscription_id uuid not null references tenant_subscriptions on delete cascade, days_before int not null,
  sent_at timestamptz not null default now(), unique (subscription_id, days_before));
create table low_balance_alerts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants on delete cascade,
  cycle_ref text not null,             -- id of the last top-up transaction (or 'initial'): one alert per cycle
  balance_paise bigint not null, sent_at timestamptz not null default now(), unique (tenant_id, cycle_ref));

-- ---------- RLS ----------
alter table payments enable row level security;
create policy member_read on payments for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on payments for all using (is_platform_admin()) with check (is_platform_admin());
alter table renewal_reminders enable row level security;
create policy member_read on renewal_reminders for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on renewal_reminders for all using (is_platform_admin()) with check (is_platform_admin());
alter table low_balance_alerts enable row level security;
create policy member_read on low_balance_alerts for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on low_balance_alerts for all using (is_platform_admin()) with check (is_platform_admin());
alter table platform_settings enable row level security;
create policy platform_only on platform_settings for all using (is_platform_admin()) with check (is_platform_admin());
alter table invoice_counters enable row level security;  -- no policies: service role only
