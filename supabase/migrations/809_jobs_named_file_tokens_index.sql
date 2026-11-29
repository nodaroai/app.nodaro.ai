-- 809 — the names of our stored files that `public.jobs` holds, indexed
-- (decided 2026-11-23): one of the places a job's file can still be named after
-- the job is deleted for good, asked before that file is removed
-- (`file_tokens_named_anywhere`; the names are `named_file_tokens`, the first
-- migration of this set).
--
-- Another job's input and output (and what a hold or a restriction set aside of it). Only settled jobs are indexed: an unfinished job is rewritten often, and its rows are read whole by the in-flight lookup instead.
--
-- THE BUILD, alone in its own file (379's, 519's, 569's, 662's and 738's
-- reasoning: each migration file runs in one transaction, so a CREATE INDEX
-- beside another would hold SHARE on both tables across both full reads).
-- Not CONCURRENTLY: `supabase db push` wraps the file in a transaction. The
-- build reads `jobs` once and holds SHARE on it while it does: reads go
-- on, writes to `jobs` wait until it finishes. Apply off-peak. The
-- lock_timeout bounds the wait for SHARE behind a long writer (a re-run takes
-- the lock before IF NOT EXISTS is checked), so a busy table fails the
-- migration, safely retried, instead of queueing its writes behind it.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_jobs_named_file_tokens
  ON public.jobs USING gin (public.named_file_tokens(ARRAY[input_data, output_data, held_output_data, held_completion_fields, held_objects, restricted_output_data, metadata, server_output, video_assembly_recovery, submission_context], ARRAY[cover_url, title]))
  WHERE status NOT IN ('pending', 'queued', 'processing', 'pending_review');
