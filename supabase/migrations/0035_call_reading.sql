-- Post-call reading: the single most useful follow-up the AI suggests after reading a call's transcript.
alter table extracted_results add column if not exists next_step text check (next_step is null or char_length(next_step) <= 200);
