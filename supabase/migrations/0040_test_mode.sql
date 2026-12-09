-- Test mode: the team gives an agent and its dashboard to a business to try. Test calls are paid by the platform.
-- Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside `botbricks`.

-- A test call is marked here, never guessed from the campaign's name: it is not charged to the business.
alter table campaigns add column is_test boolean not null default false, add column test_by text check (test_by in ('team', 'client'));
-- Test calls made before this counted as the team's, so no business starts with its allowance already used.
update campaigns set is_test = true, test_by = 'team' where name like 'Test call to %' and list_id in (select id from contact_lists where name = 'On-demand calls');
create index campaigns_test on campaigns (tenant_id, agent_id) where is_test;

-- test_limit: answered test calls the business may make with this agent. board_draft: dashboard design not yet live.
alter table agents add column test_limit int not null default 30 check (test_limit between 0 and 1000), add column board_draft jsonb;

-- The only numbers a business can ring for free.
create table test_numbers (tenant_id uuid not null references tenants on delete cascade, phone text not null, name text not null,
  added_by uuid, created_at timestamptz not null default now(), primary key (tenant_id, phone));
alter table test_numbers enable row level security;
create policy member_read on test_numbers for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on test_numbers for all using (is_platform_admin()) with check (is_platform_admin());

alter table build_requests add column script text, add column details text, add column wants text, add column agent_id uuid references agents on delete set null;
