-- AI Workflows runtime (additive). Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside the `botbricks` schema.
-- workflows / workflow_versions / workflow_runs already exist (0001) with member_read + manager_write RLS from 0002.

-- 1. Workflows: denormalised trigger type (fast event matching), an unpublished draft, a cursor for polled triggers, authorship.
alter table workflows add column description text;
alter table workflows add column trigger_type text;                 -- copied from the published version's definition
alter table workflows add column draft jsonb;                       -- builder state not yet published (may be invalid)
alter table workflows add column trigger_cursor timestamptz;        -- contact.added / schedule: only events after this fire
alter table workflows add column template_key text;
alter table workflows add column created_by uuid;
alter table workflows add column created_at timestamptz not null default now();
alter table workflows add column updated_at timestamptz not null default now();
create index workflows_tenant_trigger on workflows (tenant_id, trigger_type) where enabled;

-- 2. Versions: who published what, when.
alter table workflow_versions add column created_by uuid;
alter table workflow_versions add column created_at timestamptz not null default now();

-- 3. Runs: resumable state machine driven by the cron tick.
alter table workflow_runs add column trigger_type text;
alter table workflow_runs add column dedupe_key text;               -- e.g. conversation.completed:<conversation id>; one run per workflow + event
alter table workflow_runs add column context jsonb not null default '{}';   -- the triggering event's facts
alter table workflow_runs add column contact_id uuid references contacts on delete set null;
alter table workflow_runs add column conversation_id uuid references conversations on delete set null;
alter table workflow_runs add column next_run_at timestamptz;      -- due time (waits and retries)
alter table workflow_runs add column locked_until timestamptz;     -- lease while a worker runs it
alter table workflow_runs add column attempts int not null default 0;     -- executions (leases) so far
alter table workflow_runs add column last_error text;
alter table workflow_runs add column started_at timestamptz;
alter table workflow_runs add column finished_at timestamptz;
alter table workflow_runs add column updated_at timestamptz not null default now();
alter table workflow_runs add column started_by uuid;              -- manual runs
alter table workflow_runs add constraint workflow_runs_status_check
  check (status in ('pending','running','waiting','completed','failed','cancelled'));
create unique index workflow_runs_dedupe on workflow_runs (workflow_id, dedupe_key) where dedupe_key is not null;
create index workflow_runs_due on workflow_runs (next_run_at) where status in ('pending','waiting','running');
create index workflow_runs_tenant on workflow_runs (tenant_id, workflow_id, created_at desc);

-- 4. Step log: one row per step attempt (done / skipped / waiting / retry / failed).
create table workflow_run_steps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  run_id uuid not null references workflow_runs on delete cascade,
  step_id text not null,
  step_type text not null,
  status text not null check (status in ('done','skipped','waiting','retry','failed','cancelled')),
  attempt int not null default 1,
  message text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index workflow_run_steps_run on workflow_run_steps (run_id, created_at);
create index workflow_run_steps_tenant on workflow_run_steps (tenant_id, created_at desc);

-- 5. Metering: one usage row per run that sent something (idempotent per run).
alter table usage_records add column workflow_run_id uuid references workflow_runs on delete set null;
create unique index usage_records_workflow_run on usage_records (workflow_run_id, product_id) where workflow_run_id is not null;

-- RLS. Runs and step logs are written only by the service role (the runner); members read their tenant's.
-- (0002 gave workflow_runs manager_write; runs are system records, so replace it like webhook_deliveries in 0004.)
drop policy manager_write on workflow_runs;
create policy platform_write on workflow_runs for all using (is_platform_admin()) with check (is_platform_admin());

alter table workflow_run_steps enable row level security;
create policy member_read on workflow_run_steps for select using (is_member(tenant_id) or is_platform_admin());
create policy platform_write on workflow_run_steps for all using (is_platform_admin()) with check (is_platform_admin());
