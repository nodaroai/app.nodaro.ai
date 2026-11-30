-- 877 — public.llm_calls, alone in this file: what a deleted model call of a film was
-- counted as is kept while its day is counted again (the function is 870's); and who may
-- write it.
--
-- The table's row policy (migration 121) is the owner's, for every command, and nothing
-- revoked what the platform grants by default: with the browser's key an account could
-- write rows of its own, with a cost of its choosing, which the numbers add up. Nothing of
-- ours reads or writes it from a browser (no hit in frontend/ or packages/); every writer
-- and reader is the server. As migration 359 for pipelines: the grant goes, the policy
-- stays behind it.
--
-- Locks: SHARE ROW EXCLUSIVE on llm_calls, held until the file commits, and no lock
-- on any other table: writes to it wait, reads do not. The lock_timeout bounds the
-- wait for it.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE TRIGGER trg_analytics_keep_deleted_model_call
  AFTER DELETE ON public.llm_calls
  FOR EACH ROW
  WHEN (OLD.created_at > now() - interval '35 days')
  EXECUTE FUNCTION public.analytics_keep_deleted_model_call();

REVOKE ALL ON TABLE public.llm_calls FROM PUBLIC;
REVOKE ALL ON TABLE public.llm_calls FROM anon;
REVOKE ALL ON TABLE public.llm_calls FROM authenticated;
GRANT ALL ON TABLE public.llm_calls TO service_role;
