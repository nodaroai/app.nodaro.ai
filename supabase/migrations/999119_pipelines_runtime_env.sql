-- 999119 — which install runs a film (a Film Director pipeline).
--
-- WHY. Two installs can share one database while each has its own Redis, so
-- each has its own `pipeline-orchestration` queue. The pipelines reconcile
-- (backend/src/ee/pipelines/reconcile-cron.ts) looks for running films whose
-- drive is gone and drives them again, and it can only look in its own queue:
-- a film the other install is running has no job there, so it was taken for a
-- stalled one and driven a second time beside the first. The same mistake was
-- fixed for workflow runs by `workflow_executions.runtime_env` (migration 374).
--
-- WHAT LANDS HERE. The name of the install whose queue last took the film
-- (`RUNTIME_ENV`, else `RAILWAY_ENVIRONMENT_NAME`, else 'local':
-- backend/src/lib/runtime-env.ts). `enqueuePipelineRun`
-- (backend/src/ee/pipelines/queue.ts) writes it with every drive it asks for,
-- so a film somebody continues on another install moves to that one.
--
-- NULLABLE, NO DEFAULT, NO BACKFILL, as in 374: the value belongs to the
-- process that queues the drive, and no stored value says which install that
-- was. NULL means no install recorded itself yet; only the install named
-- 'production' reconciles those.
--
-- NO INDEX. The reconcile already picks films by `status`, and few are running
-- at a time; the owner only narrows those rows further.
--
-- A change of the catalog only, no rewrite of the table. It needs ACCESS
-- EXCLUSIVE for a moment; the lock_timeout bounds the wait for it, so a busy
-- table fails this migration (safe to run again) rather than queueing every
-- read and write behind it. The server tolerates the column's absence, so the
-- order of deploy and migration does not matter. The table is server-only
-- (359), so no grant changes.
SET LOCAL lock_timeout = '2s';

ALTER TABLE public.pipelines
  ADD COLUMN IF NOT EXISTS runtime_env text;

COMMENT ON COLUMN public.pipelines.runtime_env IS
  'Runtime environment whose queue last took this pipeline (RUNTIME_ENV / RAILWAY_ENVIRONMENT_NAME / local). The pipelines reconcile only touches rows of its own environment; NULL = not recorded, reconciled by production only.';
