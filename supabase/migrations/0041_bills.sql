-- Bills: a request for payment the platform owner raises for a business (a pack, or minutes used on credit), with an
-- optional discount. It is a proforma until paid; payment (online or recorded by hand) issues the tax invoice.
-- Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside `botbricks`.
create table bills (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  number text not null unique,
  kind text not null check (kind in ('pack','usage','credits','other')),
  status text not null default 'draft' check (status in ('draft','sent','paid','cancelled')),
  title text not null,
  lines jsonb not null,                  -- [{description, detail, amountPaise}] before discount
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  discount_label text,
  taxable_paise bigint not null check (taxable_paise > 0),
  cgst_paise bigint not null default 0,
  sgst_paise bigint not null default 0,
  igst_paise bigint not null default 0,
  total_paise bigint not null,
  gst_rate_pct numeric not null default 18,
  rates jsonb not null default '[]',     -- call rates shown on the bill, as sentences
  note text,
  due_date date not null,
  period_from date,
  period_to date,
  subscription_id uuid references tenant_subscriptions on delete set null,
  buyer jsonb not null,
  seller jsonb not null,
  remind_every_days int not null default 3 check (remind_every_days between 0 and 90),
  last_reminded_at timestamptz,
  sent_at timestamptz,
  paid_at timestamptz,
  paid_how text,
  invoice_id uuid references invoices,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index bills_tenant on bills (tenant_id, status);
alter table bills enable row level security;
create policy member_read on bills for select using ((is_member(tenant_id) and status in ('sent','paid')) or is_platform_admin());
create policy platform_write on bills for all using (is_platform_admin()) with check (is_platform_admin());

alter table payments add column bill_id uuid references bills;
alter table payments drop constraint payments_purpose_check;
alter table payments add constraint payments_purpose_check check (purpose in ('topup','pack','upgrade','renewal','bill'));
