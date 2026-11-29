-- 860 — the names of our stored files that `public.editor_project_versions` holds, indexed
-- (decided 2026-11-23): one of the places a job's file can still be named after
-- the job is deleted for good, asked before that file is removed
-- (`file_tokens_named_anywhere`).
--
-- A video-editor project version's content, as the names the backend read off it when it wrote the
-- file (`named_files`, migration 858), read once more by `named_file_tokens`
-- so the index holds exactly the names every other place's index holds, and
-- the planner weighs it as it weighs theirs (798's cost note). The second
-- index finds a version whose names are not known yet, which keeps every file.
--
-- THE BUILD, alone in its own file (379's, 519's, 569's, 662's and 738's
-- reasoning): two builds of the same table, each reading `editor_project_versions` once
-- while holding SHARE on it: reads go on, writes to `editor_project_versions` wait until
-- both finish. Not CONCURRENTLY: `supabase db push` wraps the file in a
-- transaction. Apply off-peak. The lock_timeout bounds the wait for SHARE
-- behind a long writer, so a busy table fails the migration, safely retried,
-- instead of queueing its writes behind it.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_editor_project_versions_named_file_tokens
  ON public.editor_project_versions USING gin (public.named_file_tokens(ARRAY[]::jsonb[], named_files));
CREATE INDEX IF NOT EXISTS idx_editor_project_versions_named_files_unknown
  ON public.editor_project_versions (id)
  WHERE named_files IS NULL;
