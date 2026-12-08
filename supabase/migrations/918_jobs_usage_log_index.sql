-- 918 — jobs by their usage log, for the cost-shortfall sweep.
--
-- 031 dropped `idx_jobs_usage_log_id` as never used; since then
-- ee/billing/cost-shortfall-store.ts reads
--   SELECT id, usage_log_id FROM jobs WHERE usage_log_id = ANY (…)
-- a batch at a time, and without an index each batch reads the whole table
-- (the planner's cost 3146 against 4.6 with this index, production,
-- 2026-12-08). Partial: a job that never charged has no usage log and is
-- never looked up by one.
--
-- Alone in its file and with a lock_timeout for 738's reasoning (see 917).
-- Apply off-peak.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_jobs_usage_log_id
  ON public.jobs (usage_log_id)
  WHERE usage_log_id IS NOT NULL;
