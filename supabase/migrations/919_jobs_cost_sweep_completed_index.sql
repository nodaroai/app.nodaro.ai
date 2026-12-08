-- 919 — the completed, costed jobs the cost-shortfall sweep pages through.
--
-- ee/billing/cost-shortfall-store.ts `listJobs` reads
--   WHERE status = 'completed' AND provider_cost > 0 AND usage_log_id IS NOT NULL
--     AND completed_at >= … ORDER BY completed_at DESC
-- and no index on jobs leads with completed_at for those rows (the existing
-- completed_at indexes are partial to other rows: 738, 903), so each page read
-- and sorted every completed job (the planner's cost 9954 against 2521 with a
-- plain completed_at index, production, 2026-12-08). Partial to exactly the
-- rows the sweep reads, so a failed, free or uncharged job stays out of it.
--
-- Alone in its file and with a lock_timeout for 738's reasoning (see 917).
-- Apply off-peak.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_jobs_cost_sweep_completed
  ON public.jobs (completed_at DESC)
  WHERE status = 'completed' AND provider_cost > 0 AND usage_log_id IS NOT NULL;
