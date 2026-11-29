-- 859 — the names of our stored files that `public.editor_projects` holds, indexed
-- (decided 2026-11-23): the GIN index on those names is DEFERRED (decided
-- 2026-11-29). The other index builds of this set exceeded the migration
-- statement limit on production-sized tables, so their migrations build
-- nothing, and this place's GIN index is built later with them by a
-- non-blocking method. Its definition is this place's probe in the lookup
-- (`file_tokens_named_anywhere`, the `*_file_tokens_named_anywhere.sql`
-- migration): the same `named_file_tokens(...)` expression. Until it is
-- built the lookup reads this table without it (the same answers, more
-- slowly), and the removal of a deleted job's files stays off
-- (DELETED_JOB_FILE_REMOVAL).
--
-- Built here: the small index that finds a project with content whose names
-- are not read yet, which keeps every file (migration 858's rule), read by
-- the lookup and by the backend's one-off pass over existing projects
-- (ee/lib/editor-projects/named-files-backfill.ts): a btree over the ids of a
-- small table, built in a moment. The lock_timeout bounds the wait for SHARE
-- behind a long writer where the file runs in a transaction.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_editor_projects_named_files_unknown
  ON public.editor_projects (id)
  WHERE named_files IS NULL AND blob_key IS NOT NULL;
