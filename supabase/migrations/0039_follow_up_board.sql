-- The campaign dashboard as a follow-up board. Unqualified names on purpose (see scripts/build-botbricks-schema.sh).

-- How one agent's board reads (list names, plain explanations, staff ticks, splits). Presentation only: it never changes
-- what the agent says, so it needs no new version and no approval.
alter table agents add column board jsonb;

-- Ticks staff put on a person, e.g. "Link sent".
alter table campaign_contacts add column marks text[] not null default '{}';
