-- Branch-level access, remaining gaps (additive). Unqualified names on purpose: scripts/build-botbricks-schema.sh runs this inside `botbricks`.

-- 1. API keys can be limited to branches. Empty = every branch (same meaning as memberships.branch_ids).
--    A key created by a branch-restricted admin always carries that admin's branches.
alter table api_keys add column branch_ids uuid[] not null default '{}';

-- 2. Do-not-contact entries remember which branch added them, so restricted members only SEE their branches' entries.
--    Enforcement stays tenant-wide: a number on any branch's list is never called by any branch.
alter table dnc_entries add column branch_id uuid references branches on delete set null;
create index dnc_entries_branch on dnc_entries (tenant_id, branch_id);

-- 3. Scheduled reports: who set them up, and when (for the management screen).
alter table scheduled_reports add column created_by uuid;
alter table scheduled_reports add column created_at timestamptz not null default now();
