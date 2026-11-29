-- 807 — the names of our stored files that `public.workflow_executions` holds, indexed
-- (decided 2026-11-23): one of the places a job's file can still be named after
-- the job is deleted for good, asked before that file is removed
-- (`file_tokens_named_anywhere`; the names are `named_file_tokens`, the first
-- migration of this set).
--
-- A run's node states, its inline graph and inputs. Only settled runs are indexed: a running run rewrites its node states on every node, and its rows are read whole by the in-flight lookup instead.
--
-- THE BUILD, alone in its own file (379's, 519's, 569's, 662's and 738's
-- reasoning: each migration file runs in one transaction, so a CREATE INDEX
-- beside another would hold SHARE on both tables across both full reads).
-- Not CONCURRENTLY: `supabase db push` wraps the file in a transaction. The
-- build reads `workflow_executions` once and holds SHARE on it while it does: reads go
-- on, writes to `workflow_executions` wait until it finishes. Apply off-peak. The
-- lock_timeout bounds the wait for SHARE behind a long writer (a re-run takes
-- the lock before IF NOT EXISTS is checked), so a busy table fails the
-- migration, safely retried, instead of queueing its writes behind it.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_workflow_executions_named_file_tokens
  ON public.workflow_executions USING gin (public.named_file_tokens(ARRAY[node_states, inline_graph, input_overrides, trigger_data, video_link_files], ARRAY[]::text[]))
  WHERE status NOT IN ('pending', 'running', 'stopping');
