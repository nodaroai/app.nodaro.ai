-- 863 — Whose storage gets a deleted job's file's charge back, on its retry
-- record (decided 2026-11-23).
--
-- A job deleted for good writes every file it leaves to remove on the
-- storage-delete retry list (migration 496, source `job-delete`) before the
-- file is removed after the delete has answered
-- (backend/src/lib/deleted-job-file-deferral.ts): a process that stops before
-- the removal ends leaves the record, and the retry pass finishes it. A
-- deliverable's charge is given back by whichever path deletes it, at most
-- once, so the record says whose it is: `give_back_to`, the owner whose storage
-- gets the file's charge back when it is deleted, or NULL when nothing is given
-- back (a recorded file, whose bytes the delete itself gave back; a file a
-- Library row was counted for; any other source's record, which the backend
-- writes with NULL). The backend writes these records only on a database that
-- has this column: the column arrives with the release whose retry pass reads
-- them. Server-written only, like the rest of the table (service role, no
-- client grant).
--
-- Safe to re-run. ADD COLUMN with no default rewrites nothing; it takes ACCESS
-- EXCLUSIVE on the table for a moment, bounded by the lock_timeout.
SET LOCAL lock_timeout = '2s';

ALTER TABLE public.storage_delete_retries ADD COLUMN IF NOT EXISTS give_back_to UUID;

COMMENT ON COLUMN public.storage_delete_retries.give_back_to IS
  'For a deleted job''s file (source job-delete): the owner whose storage gets its charge back when the retry pass deletes it; null for none.';
