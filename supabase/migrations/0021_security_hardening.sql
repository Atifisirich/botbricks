-- Security hardening (additive). Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside the `botbricks` schema.

-- 1. A signed-in user could insert audit rows for ANY tenant (forged history). Inserts must target a tenant they belong to.
drop policy audit_insert on audit_logs;
create policy audit_insert on audit_logs for insert
  with check (actor_id = auth.uid() and ((tenant_id is not null and is_member(tenant_id)) or is_platform_admin()));

-- 2. tenant_admin_update let a tenant admin edit their own tenant row directly, including status (un-suspend / un-expire themselves)
--    and exports_enabled. Those columns are platform-controlled. The app connects as the service role (auth.uid() is null) and is unaffected.
create function tenants_guard_platform_columns() returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and not is_platform_admin()
     and (new.status is distinct from old.status or new.exports_enabled is distinct from old.exports_enabled or new.id is distinct from old.id) then
    raise exception 'tenants.status and tenants.exports_enabled can only be changed by a platform admin' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger tenants_platform_columns before update on tenants for each row execute function tenants_guard_platform_columns();
