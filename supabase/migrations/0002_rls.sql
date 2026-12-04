-- Row Level Security. Helper functions are SECURITY DEFINER so policies can read memberships without recursion.
create function is_platform_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from platform_admins where user_id = auth.uid()) $$;
create function is_member(t uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from memberships where tenant_id = t and user_id = auth.uid()) $$;
create function has_role(t uuid, roles member_role[]) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from memberships where tenant_id = t and user_id = auth.uid() and role = any(roles)) $$;

do $$
declare r record;
begin
  -- Tenant-scoped tables: members read; admin+manager write (finer policies below override for billing/admin tables).
  for r in select c.table_name from information_schema.columns c
           join information_schema.tables t on t.table_name=c.table_name and t.table_schema=current_schema() and t.table_type='BASE TABLE'
           where c.table_schema=current_schema() and c.column_name='tenant_id'
             and c.table_name not in ('dnc_entries','audit_logs','tenants','memberships','wallets','wallet_transactions','invoices','usage_records',
                                      'tenant_subscriptions','entitlements','rate_cards','api_keys','webhooks','phone_numbers','channels')
  loop
    execute format('alter table %I enable row level security', r.table_name);
    execute format('create policy member_read on %I for select using (is_member(tenant_id) or is_platform_admin())', r.table_name);
    execute format('create policy manager_write on %I for all using (has_role(tenant_id, ''{tenant_admin,agent_manager}'')) with check (has_role(tenant_id, ''{tenant_admin,agent_manager}''))', r.table_name);
  end loop;
  -- Admin-write, member-read (money, config, integrations)
  for r in select unnest(array['wallets','wallet_transactions','invoices','usage_records','tenant_subscriptions','entitlements','rate_cards','phone_numbers','channels']) as table_name
  loop
    execute format('alter table %I enable row level security', r.table_name);
    execute format('create policy member_read on %I for select using (is_member(tenant_id) or is_platform_admin())', r.table_name);
    execute format('create policy platform_write on %I for all using (is_platform_admin()) with check (is_platform_admin())', r.table_name);
  end loop;
  -- Secrets-ish tables: tenant_admin only (no viewer/manager read)
  for r in select unnest(array['api_keys','webhooks']) as table_name loop
    execute format('alter table %I enable row level security', r.table_name);
    execute format('create policy admin_all on %I for all using (has_role(tenant_id, ''{tenant_admin}'') or is_platform_admin()) with check (has_role(tenant_id, ''{tenant_admin}'') or is_platform_admin())', r.table_name);
  end loop;
end $$;

-- Money tables: tenants can never write directly (wallet credits / usage come from service role / SECURITY DEFINER fns only).
-- phone_numbers, channels: platform-managed.

alter table tenants enable row level security;
create policy tenant_read on tenants for select using (is_member(id) or is_platform_admin());
create policy tenant_admin_update on tenants for update using (has_role(id,'{tenant_admin}')) with check (has_role(id,'{tenant_admin}'));
create policy tenant_platform_all on tenants for all using (is_platform_admin()) with check (is_platform_admin());

alter table memberships enable row level security;
create policy mem_self_or_peer on memberships for select using (user_id = auth.uid() or is_member(tenant_id) or is_platform_admin());
create policy mem_admin_write on memberships for all using (has_role(tenant_id,'{tenant_admin}') or is_platform_admin())
  with check (has_role(tenant_id,'{tenant_admin}') or is_platform_admin());

alter table dnc_entries enable row level security;
create policy dnc_read on dnc_entries for select using ((tenant_id is not null and is_member(tenant_id)) or is_platform_admin());
create policy dnc_tenant_write on dnc_entries for all using (tenant_id is not null and has_role(tenant_id,'{tenant_admin,agent_manager}') or is_platform_admin())
  with check (tenant_id is not null and has_role(tenant_id,'{tenant_admin,agent_manager}') or is_platform_admin());

alter table audit_logs enable row level security;
create policy audit_read on audit_logs for select using ((tenant_id is not null and has_role(tenant_id,'{tenant_admin}')) or is_platform_admin());
create policy audit_insert on audit_logs for insert with check (actor_id = auth.uid());

alter table profiles enable row level security;
create policy prof_self on profiles for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy prof_peer on profiles for select using (exists (select 1 from memberships a join memberships b on a.tenant_id=b.tenant_id
  where a.user_id = auth.uid() and b.user_id = profiles.user_id));

-- Platform catalogue tables: any signed-in user reads; only super admin writes.
do $$ declare t text; begin
  foreach t in array array['business_categories','products','packs','pack_addons','bundles','templates','voices'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy catalogue_read on %I for select using (auth.uid() is not null)', t);
    execute format('create policy catalogue_write on %I for all using (is_platform_admin()) with check (is_platform_admin())', t);
  end loop;
  foreach t in array array['provider_configs','platform_admins'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy platform_only on %I for all using (is_platform_admin()) with check (is_platform_admin())', t);
  end loop;
end $$;
