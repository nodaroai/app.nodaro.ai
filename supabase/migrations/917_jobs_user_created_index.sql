-- 917 — the index every per-user job listing reads, back in place.
--
-- Migration 016 declared it (`idx_jobs_user_id_created_at`) and no later
-- migration drops it, yet production does not have it (found 2026-12-08, after
-- the database stopped answering for three hours): the listing
--   WHERE user_id = … AND parent_job_id IS NULL AND deleted_at IS NULL [AND status = … | AND input_data->>'type' = …]
--   ORDER BY created_at DESC LIMIT …
-- (GET /v1/jobs: each product's history, the journey health reads, the MCP
-- history) reached one user's rows through `idx_jobs_user_stats` and sorted
-- them, up to 5 s a call. A database that still has 016's index is left as it
-- is (IF NOT EXISTS, the same name and definition).
--
-- Alone in its file for 738's reasoning: each migration file runs in one
-- transaction, so the build takes SHARE on jobs once — writes wait for it,
-- reads do not. Apply off-peak. The lock_timeout bounds the wait for SHARE
-- behind a long writer: a failed, safely retried migration rather than every
-- jobs write queued behind it.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_jobs_user_id_created_at
  ON public.jobs (user_id, created_at DESC);
