-- 878 — public.workflow_executions, alone in this file: what the runs of a deleted
-- workflow run were part of, and that somebody asked for it, are kept while their
-- days are counted again (the function is 870's).
--
-- Locks: SHARE ROW EXCLUSIVE on workflow_executions, held until the file commits,
-- and no lock on any other table: writes to it wait, reads do not. The lock_timeout
-- bounds the wait for it.
SET LOCAL lock_timeout = '2s';

-- Before: the runs lose their link as it goes. A resumed run's jobs can be younger than it by weeks.
CREATE OR REPLACE TRIGGER trg_analytics_keep_run_places
  BEFORE DELETE ON public.workflow_executions
  FOR EACH ROW
  WHEN (OLD.created_at > now() - interval '70 days')
  EXECUTE FUNCTION public.analytics_keep_run_places();
