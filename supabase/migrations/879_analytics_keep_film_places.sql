-- 879 — public.pipelines, alone in this file: what the runs of a deleted film were
-- part of, and that somebody asked for it, are kept while their days are counted
-- again (the function is 870's).
--
-- Locks: SHARE ROW EXCLUSIVE on pipelines, held until the file commits, and no lock
-- on any other table: writes to it wait, reads do not. The lock_timeout bounds the
-- wait for it.
SET LOCAL lock_timeout = '2s';

-- Before: the runs lose their link as it goes.
CREATE OR REPLACE TRIGGER trg_analytics_keep_film_places
  BEFORE DELETE ON public.pipelines
  FOR EACH ROW
  WHEN (OLD.created_at > now() - interval '70 days')
  EXECUTE FUNCTION public.analytics_keep_film_places();
