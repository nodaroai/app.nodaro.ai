-- 885 — Queue every settled job, run and app run for its file names to be
-- read (decided 2026-11-30).
--
-- 884 keeps a row's file names beside it and queues a row on every write of a
-- column they are read from. The rows written before it are queued here, once:
-- every settled job and run (the in-flight ones are searched by job id, and
-- the trigger queues each when it settles) and every app run. The backend's
-- filler then reads them at its own pace. Each INSERT reads the source table's
-- heap only: its ids and its status, no value cast to text and none
-- detoasted. A row already queued (written since 884) is left as it is.
--
-- ITS OWN FILE, AND IN THIS ORDER. Until this file commits, a write to a row
-- it has queued waits on the row's new queue entry (the trigger's upsert meets
-- the uncommitted insert), while holding ROW EXCLUSIVE on its table. So
-- nothing here takes a stronger lock: the old indexes are dropped by 886, in
-- a transaction of its own, after the lookup has switched to the queue — an
-- ACCESS EXCLUSIVE drop in this transaction could deadlock with such a write.
-- Jobs first, then runs, then app runs: an app run is written most often while
-- it runs, so the time its writes can wait here is kept shortest.
--
-- The statuses are the backend's `IN_FLIGHT_JOB_STATUSES` and
-- `ACTIVE_EXECUTION_STATUSES`, the lists `file_names_row_in_flight` (884)
-- holds; the proof (stored-file-names.behavior.sql) runs this file against a
-- row of every status and holds the two equal.
--
-- Locks: ACCESS SHARE on jobs, workflow_executions and app_runs (a plain
-- read; nothing waits on it but a table rewrite), ROW EXCLUSIVE on
-- file_names_unread. Safe to re-run: ON CONFLICT DO NOTHING.
SET LOCAL lock_timeout = '2s';

INSERT INTO public.file_names_unread (place, row_id)
SELECT 'jobs', j.id
  FROM public.jobs AS j
 WHERE j.status NOT IN ('pending', 'queued', 'processing', 'pending_review')
ON CONFLICT DO NOTHING;

INSERT INTO public.file_names_unread (place, row_id)
SELECT 'workflow_executions', we.id
  FROM public.workflow_executions AS we
 WHERE we.status NOT IN ('pending', 'running', 'stopping')
ON CONFLICT DO NOTHING;

INSERT INTO public.file_names_unread (place, row_id)
SELECT 'app_runs', ar.id
  FROM public.app_runs AS ar
ON CONFLICT DO NOTHING;
