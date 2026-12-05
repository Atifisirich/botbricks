-- 0030's check used '{1,512}', but Postgres regex repetition counts stop at 255, so every insert into
-- whatsapp_templates failed with "invalid repetition count(s)". Same rule (Meta allows up to 512 chars), valid regex.
alter table whatsapp_templates drop constraint if exists whatsapp_templates_name_check;
alter table whatsapp_templates add constraint whatsapp_templates_name_check
  check (name ~ '^[a-z0-9_]+$' and char_length(name) <= 512);

-- Workflow step logs written in the same tick share one created_at (the run's logical clock), so "order by created_at, id"
-- showed them in random order. A monotonic sequence keeps the log in the order the steps ran.
alter table workflow_run_steps add column if not exists seq bigint generated always as identity;
create index if not exists workflow_run_steps_run_seq on workflow_run_steps(run_id, seq);

-- Same problem for conversation events: a WhatsApp message and the agent's reply are written in one tick with one timestamp,
-- so "latest message" and the merge order of extracted answers were random. Order by seq as the tie-breaker.
alter table conversation_events add column if not exists seq bigint generated always as identity;
