-- 946 — the reconcile cron's index of held files (migration 945, decided
-- 2026-12-09).
--
-- The sweep that finishes and expires a blocked result's held files reads this
-- install's 'pending' and 'held' records by expiry, every tick, whether or not
-- anything is held. This partial index holds only those records: a handful at
-- any time, none on a deployment that holds nothing, so each read of an empty
-- index costs nothing.
--
-- A file of its own, so its build runs in its own transaction, under the
-- SHARE lock an index build takes (reads go on; a check being recorded waits
-- for the build), never under 945's ACCESS EXCLUSIVE lock on the same table.
-- `content_checks` is days old, so the build reads little; `lock_timeout`
-- bounds the wait for the lock.
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS content_checks_held_sweep
  ON public.content_checks (runtime_env, held_until)
  WHERE held_state IN ('pending', 'held');
