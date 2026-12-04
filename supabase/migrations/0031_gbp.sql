-- Google Business Profile agents (additive). Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside `botbricks`.
-- Every table carries tenant_id and has RLS (same helpers as 0002 / 0021). The app writes with the service role and scopes by tenant_id in code.
-- OAuth tokens are stored ENCRYPTED (AES-256-GCM, key GBP_TOKEN_KEY in env, tenant id as associated data); plaintext tokens never touch the DB.

-- ---------- one Google connection per tenant ----------
create table gbp_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references tenants on delete cascade,
  provider text not null check (provider in ('google','mock')),
  status text not null default 'active' check (status in ('active','revoked','error')),
  google_email text,
  refresh_token_enc text,                      -- "v1:<base64(iv|tag|ciphertext)>"; null for the mock provider
  access_token_enc text,
  access_token_expires_at timestamptz,
  scope text,
  connected_by uuid,
  connected_at timestamptz not null default now(),
  last_sync_at timestamptz,
  last_error text
);

-- ---------- listings (Business Profile locations), each mapped to a branch + the agent that drafts replies ----------
create table gbp_locations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  connection_id uuid not null references gbp_connections on delete cascade,
  account_name text not null,                  -- accounts/{accountId}
  location_name text not null,                 -- locations/{locationId}
  title text not null,
  address text,
  branch_id uuid references branches on delete set null,
  agent_id uuid references agents on delete set null,
  enabled boolean not null default false,      -- sync only after the tenant maps it
  auto_publish_positive boolean not null default false,  -- publish AI replies to 4-5 star reviews without approval
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (tenant_id, location_name)
);
create index gbp_locations_tenant on gbp_locations (tenant_id, enabled);

-- ---------- reviews: one row per Google review, each linked to a conversation (channel 'gbp') ----------
create table gbp_reviews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  location_id uuid not null references gbp_locations on delete cascade,
  conversation_id uuid unique references conversations on delete set null,
  branch_id uuid references branches on delete set null,
  review_name text not null,                   -- accounts/*/locations/*/reviews/{reviewId}
  review_id text not null,
  rating int check (rating between 1 and 5),
  comment text not null default '',
  author_name text not null default '',
  review_created_at timestamptz,
  review_updated_at timestamptz,
  external_reply text,                         -- a reply that already exists on Google (written outside BotBricks)
  status text not null default 'new' check (status in ('new','draft','published','failed','replied_externally','skipped')),
  draft_reply text,
  draft_source text check (draft_source in ('ai','template','human')),
  draft_edited boolean not null default false,
  topic text,
  sentiment text check (sentiment in ('positive','neutral','negative')),
  needs_follow_up boolean not null default false,
  approved_by uuid,
  approved_at timestamptz,
  auto_published boolean not null default false,
  published_reply text,
  published_at timestamptz,
  publish_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, review_name)
);
create index gbp_reviews_queue on gbp_reviews (tenant_id, status, review_created_at desc);
create index gbp_reviews_location on gbp_reviews (location_id, review_created_at desc);

-- ---------- posts (updates / offers / events): AI-drafted from a brief, approved, then published (optionally scheduled) ----------
create table gbp_posts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  location_id uuid not null references gbp_locations on delete cascade,
  branch_id uuid references branches on delete set null,
  topic_type text not null default 'STANDARD' check (topic_type in ('STANDARD','EVENT','OFFER')),
  brief text,
  summary text not null default '' check (char_length(summary) <= 1500),
  event_title text,
  event_start timestamptz,
  event_end timestamptz,
  offer_coupon text,
  offer_terms text,
  offer_url text,
  cta_type text check (cta_type in ('BOOK','ORDER','SHOP','LEARN_MORE','SIGN_UP','CALL')),
  cta_url text,
  status text not null default 'draft' check (status in ('draft','approved','published','failed','cancelled')),
  publish_at timestamptz,                      -- null = publish as soon as it is approved
  provider_post_name text,
  created_by uuid,
  approved_by uuid,
  approved_at timestamptz,
  published_at timestamptz,
  publish_error text,
  attempts int not null default 0,
  usage_record_id uuid,                        -- set once billed (idempotency for metering)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index gbp_posts_due on gbp_posts (status, publish_at) where status = 'approved';
create index gbp_posts_tenant on gbp_posts (tenant_id, created_at desc);

-- ---------- RLS ----------
-- Connection holds (encrypted) credentials: tenant admins may read it; only the platform (service role / super admin) writes.
alter table gbp_connections enable row level security;
create policy admin_read on gbp_connections for select using (has_role(tenant_id, '{tenant_admin}') or is_platform_admin());
create policy platform_write on gbp_connections for all using (is_platform_admin()) with check (is_platform_admin());

-- Location mapping: members read, tenant admins change.
alter table gbp_locations enable row level security;
create policy member_read on gbp_locations for select using (is_member(tenant_id) or is_platform_admin());
create policy admin_write on gbp_locations for all using (has_role(tenant_id, '{tenant_admin}') or is_platform_admin())
  with check (has_role(tenant_id, '{tenant_admin}') or is_platform_admin());

-- Reviews and posts: members read; admins and agent managers write (viewers are read-only), same as other tenant tables.
do $$ declare t text; begin
  foreach t in array array['gbp_reviews','gbp_posts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy member_read on %I for select using (is_member(tenant_id) or is_platform_admin())', t);
    execute format('create policy manager_write on %I for all using (has_role(tenant_id, ''{tenant_admin,agent_manager}'') or is_platform_admin()) with check (has_role(tenant_id, ''{tenant_admin,agent_manager}'') or is_platform_admin())', t);
  end loop;
end $$;

-- ---------- catalogue: PLACEHOLDER pack + rate card for product 'gbp' (only when the product row exists; seed.sql repeats this) ----------
-- PLACEHOLDER pricing, to be decided by the owner and editable by a super admin: Rs 2.00 (200 paise) per published reply or post.
insert into packs(product_id,slug,name,price_paise,max_active_agents,max_users,max_concurrent,bundled_units,is_custom)
  select id,'gbp_starter','GBP Starter (placeholder price)',1200000,3,5,1,100,false from products where slug='gbp'
  on conflict (product_id, slug) do nothing;
insert into rate_cards(product_id,rate_paise,floor_paise,pulse_seconds,charge_unanswered)
  select p.id,200,200,60,false from products p where p.slug='gbp'
    and not exists (select 1 from rate_cards r where r.product_id=p.id and r.tenant_id is null and r.pack_id is null);
