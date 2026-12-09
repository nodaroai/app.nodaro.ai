-- 928 — indexes for the foreign keys whose parent deletes, or whose lookups,
-- read the whole child table (decided 2026-12-08).
--
-- A foreign key with no index leading on its column costs nothing until its
-- parent row is deleted: then Postgres looks for the referencing rows (to
-- cascade, set them NULL or refuse), and without an index that is a full read
-- of the child table, once for every parent row deleted. A query filtering the
-- child on the column reads it whole the same way. Indexed here are the keys
-- where that read happens on a real path and the child table is large or
-- growing. The foreign keys on small admin, settings and moderation tables, on
-- tables no longer written, and on columns whose parent is never deleted and
-- that nothing filters on, are left as they are: an index there only slows
-- writes.
--
-- Partial (`WHERE … IS NOT NULL`) where most rows hold no value: the lookup a
-- parent delete makes (`col = $1`) implies the predicate, so the partial index
-- serves it, and a row without a value costs nothing to index.
--
-- credit_cost_audit.job_id   SET NULL from jobs. Jobs are deleted outright (a
--   person's delete, a workflow or project delete), and each deleted job reads
--   the whole audit table (about 30 MB) to find nothing: no writer sets job_id
--   today, so this index is empty.
-- app_reports.job_id, app_reports.execution_id   SET NULL from jobs and
--   workflow_executions; the expunge redaction filters on both. The unique
--   (kind, job_id) and (kind, execution_id) indexes do not lead with the
--   column, so each such lookup reads one of them whole, more of it as reports
--   accumulate.
-- app_reports.user_id   SET NULL from auth.users; the admin reports list
--   filters on it.
-- job_policy_decisions.resolver_user_id   SET NULL from auth.users. The table
--   holds a row for each decision a policy made on a job; the column is set
--   only on the decisions an admin made, resolving a hold.
-- generation_sessions.workspace_id   CASCADE from workspaces; the session lists
--   filter on it.
-- session_items.imported_from_session_id   SET NULL from generation_sessions,
--   which people delete.
-- copilot_messages.turn_id   CASCADE from copilot_turns. Deleting a workflow
--   (or an account) deletes its copilot threads and their turns, and each
--   deleted turn reads the whole message table.
-- workflows.template_id   NO ACTION from workflow_templates, which deleting a
--   template's source workflow deletes (CASCADE). Set only on the workflows
--   made from a template.
--
-- Not CONCURRENTLY: `supabase db push` runs each file in a transaction (379,
-- 481). Each build takes SHARE on its table (writes wait, reads do not) and
-- holds it until the file commits, so the tables written in the background
-- come first and the ones people write as they work (sessions, copilot,
-- workflows) last, where their writes wait the least. Every table read here is
-- small (the largest, credit_cost_audit, about 30 MB). Apply off-peak. The
-- lock_timeout bounds the wait for each SHARE behind a long writer: a failed,
-- safely retried migration rather than every write queued behind it (738's
-- reasoning).
SET LOCAL lock_timeout = '2s';

CREATE INDEX IF NOT EXISTS idx_credit_cost_audit_job_id
  ON public.credit_cost_audit (job_id)
  WHERE job_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_reports_job_id
  ON public.app_reports (job_id)
  WHERE job_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_reports_execution_id
  ON public.app_reports (execution_id)
  WHERE execution_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_reports_user_id
  ON public.app_reports (user_id);

CREATE INDEX IF NOT EXISTS idx_job_policy_decisions_resolver_user_id
  ON public.job_policy_decisions (resolver_user_id)
  WHERE resolver_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_generation_sessions_workspace_id
  ON public.generation_sessions (workspace_id)
  WHERE workspace_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_session_items_imported_from_session_id
  ON public.session_items (imported_from_session_id)
  WHERE imported_from_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_copilot_messages_turn_id
  ON public.copilot_messages (turn_id);

CREATE INDEX IF NOT EXISTS idx_workflows_template_id
  ON public.workflows (template_id)
  WHERE template_id IS NOT NULL;
