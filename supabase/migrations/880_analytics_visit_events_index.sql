-- 880 — public.journey_events (migration 795), alone in this file: a visit that is
-- removed is taken off its events, which nothing else finds by their visit.
--
-- Locks: SHARE on journey_events while the index is made, and no lock on any other
-- table: writes to it wait, reads do not. The lock_timeout bounds the wait for it.
SET LOCAL lock_timeout = '2s';

CREATE INDEX IF NOT EXISTS idx_journey_events_session ON public.journey_events (session_id) WHERE session_id IS NOT NULL;
