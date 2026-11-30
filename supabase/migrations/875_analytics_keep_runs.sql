-- 875 — public.jobs, alone in this file: what a deleted run was counted as is kept
-- while its day is counted again (the function is 870's).
--
-- Locks: SHARE ROW EXCLUSIVE on jobs (a trigger is being attached), on a first
-- apply and on a re-run alike, held until the file commits, and no lock on any
-- other table: writes to jobs wait for it, reads do not. The lock_timeout bounds
-- the wait for it behind a long writer: a failed migration that is simply run
-- again, never writes queued behind it.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE TRIGGER trg_analytics_keep_deleted_run
  AFTER DELETE ON public.jobs
  FOR EACH ROW
  -- The run that holds a message's credits is counted by the message.
  WHEN (OLD.created_at > now() - interval '35 days' AND OLD.provider_kind IS DISTINCT FROM 'copilot-turn')
  EXECUTE FUNCTION public.analytics_keep_deleted_run();
