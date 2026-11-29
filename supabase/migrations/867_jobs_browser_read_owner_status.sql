-- 867 — browser roles read only a job's id, owner and status, and only the
-- jobs that are theirs (or every job, for an admin).
--
-- 1. COLUMNS. `authenticated` may SELECT (id, user_id, status) on jobs; `anon`
--    has no privilege on the table at all. A job's result and everything else
--    about it comes through the API (GET /v1/jobs, GET /v1/jobs/status, the MCP
--    job tools), which shapes what each caller sees. The one browser reader,
--    the studios' job sync
--    (frontend/src/components/editor/location-studio/use-jobs-realtime-sync.ts),
--    takes a job's id and status from Realtime and reads the job itself from
--    GET /v1/jobs/status once it has finished. The three columns are what that
--    subscription needs: the primary key (Realtime refuses a change whose key
--    the role cannot read), the owner (the channel's filter) and the status.
--    A new column stays private until a migration grants it.
--
--    Table-level REVOKE first, then the column GRANT, as 347 and 598 do: a
--    column REVOKE under a table grant does nothing, and a table-level REVOKE
--    also removes every column grant of that privilege, so the whole set is
--    stated here.
--
-- 2. ROWS. The SELECT policy keeps a job to its owner and to admins. Published
--    work reaches other people through the API alone (the gallery and every
--    other server read run as the service role), so no browser read of this
--    table needs a row that is not the reader's. The policy keeps 032's name
--    and roles; the restrictive policies (561's deleted job, 581's restricted
--    job) are untouched and still apply on top of it. `is_admin()` is asked
--    once per statement, as those two policies ask it.
--
-- Nothing else changes: replica identity, the Realtime publication and every
-- write privilege stay as they are. Locks: DROP and CREATE POLICY take ACCESS
-- EXCLUSIVE on jobs for a moment, bounded by the lock_timeout; no row is read
-- or written. Safe to re-run.
--
-- Proofs: supabase/tests/jobs-browser-read.behavior.sql (the reads, as each
-- role) and supabase/tests/jobs-cost-privacy.behavior.sql (the exact column set).
SET LOCAL lock_timeout = '2s';

REVOKE SELECT ON TABLE public.jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, status) ON TABLE public.jobs TO authenticated;

DROP POLICY IF EXISTS "Users can read own jobs" ON public.jobs;
CREATE POLICY "Users can read own jobs" ON public.jobs
  FOR SELECT USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
  );
