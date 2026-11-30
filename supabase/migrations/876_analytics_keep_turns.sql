-- 876 — public.copilot_turns, alone in this file: what a deleted message to the
-- assistant was counted as is kept while its day is counted again (the function is
-- 870's), and an index for one account's messages: its day, and what it did last.
--
-- Locks: SHARE ROW EXCLUSIVE on copilot_turns (the trigger first, so the index asks
-- for nothing more), held until the file commits, and no lock on any other table:
-- writes to it wait, reads do not. The lock_timeout bounds the wait for it.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE TRIGGER trg_analytics_keep_deleted_turn
  AFTER DELETE ON public.copilot_turns
  FOR EACH ROW
  WHEN (OLD.started_at > now() - interval '35 days')
  EXECUTE FUNCTION public.analytics_keep_deleted_turn();

CREATE INDEX IF NOT EXISTS idx_copilot_turns_user_started ON public.copilot_turns (user_id, started_at DESC);
