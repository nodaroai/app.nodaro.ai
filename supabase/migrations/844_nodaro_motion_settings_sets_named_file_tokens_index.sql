-- 844 — the names of our stored files that `public.nodaro_motion_settings_sets` holds, indexed
-- (decided 2026-11-23): one of the places a job's file can still be named after
-- the job is deleted for good, asked before that file is removed
-- (`file_tokens_named_anywhere`; the names are `named_file_tokens`, the first
-- migration of this set).
--
-- A stored settings set of the admin's motion page.
--
-- THE BUILD, alone in its own file (379's, 519's, 569's, 662's and 738's
-- reasoning: each migration file runs in one transaction, so a CREATE INDEX
-- beside another would hold SHARE on both tables across both full reads).
-- Not CONCURRENTLY: `supabase db push` wraps the file in a transaction. The
-- build reads `nodaro_motion_settings_sets` once and holds SHARE on it while it does: reads go
-- on, writes to `nodaro_motion_settings_sets` wait until it finishes. Apply off-peak. The
-- lock_timeout bounds the wait for SHARE behind a long writer (a re-run takes
-- the lock before IF NOT EXISTS is checked), so a busy table fails the
-- migration, safely retried, instead of queueing its writes behind it.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_nodaro_motion_settings_sets_named_file_tokens
  ON public.nodaro_motion_settings_sets USING gin (public.named_file_tokens(ARRAY[settings], ARRAY[]::text[]));
