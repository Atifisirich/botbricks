-- What each call cost the platform, split by who is paid (Sarvam or Plivo). Calls made before this stay null: only their total is known.
alter table usage_records add column if not exists cost_parts jsonb;
