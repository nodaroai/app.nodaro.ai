-- 890 — A stopping process hands its stored-file-names claims back at once
-- (decided 2026-12-01).
--
-- The filler (884) claims unread rows for a lease (600 seconds), and at most
-- ONE large row is claimed at a time across every process. A process that
-- stops while it reads (a deploy's SIGTERM) used to leave its claims to run
-- out: every large row of a backfill then waited up to the whole lease per
-- deploy, and so did the slot for every other large row.
--
-- `file_names_release(place, row_ids, queued_ats, attempts)` lets go of the
-- caller's own claims: each row named by its claim's queue time AND attempts,
-- exactly as its page returned them (the token `file_names_defer`,
-- `file_names_renew_claim` and `file_names_claim_large` use: a write queues
-- the row under a new queue time and counts from 0, a later claim counts one
-- more, so a claim another process holds now, or one a write has queued
-- again, matches neither and is left as it is). A released row is unclaimed
-- (`claimed_until` NULL) and no longer the large claim (`claimed_large`
-- false): the next page of any process may take it, or, when it was the
-- large row, take another, at once. Nothing else changes: `attempts` stays
-- as it was (a count that went down would give the next claimant a token its
-- last holder still has; the next claim counts one more, so the back-off a
-- later failure earns is unchanged), `large_text` stays (a whole read's
-- answer still holds for this text), nothing is recorded and nothing is
-- backed off. A row too large is never claimed and is left alone. Answers how
-- many rows it let go; fewer than named is ordinary (the claim was no longer
-- the caller's, or a writer held the entry: a release never waits on one, and
-- that claim then runs out as before).
--
-- The caller names only claims it still holds: a row it has backed off keeps
-- the same queue time and attempts, so its back-off would be let go too.
--
-- No large-row lock is taken: freeing the slot is clearing `claimed_large`,
-- which the next page's check (after its own lock) sees once this commits; a
-- renewal still in flight for the released claim finds it unclaimed and
-- answers false (its lease must be live by the clock).
--
-- Service role only, like 884's functions. Safe to re-run.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.file_names_release(p_place text, p_row_ids uuid[], p_queued_ats timestamptz[], p_attempts integer[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_released integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stored_file_name_sources() AS s WHERE s.place = p_place) THEN
    RAISE EXCEPTION 'file_names_release: unknown place %', p_place USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF coalesce(array_ndims(p_row_ids), 1) <> 1 OR coalesce(array_ndims(p_queued_ats), 1) <> 1 OR coalesce(array_ndims(p_attempts), 1) <> 1
     OR coalesce(cardinality(p_row_ids), 0) <> coalesce(cardinality(p_queued_ats), 0)
     OR coalesce(cardinality(p_row_ids), 0) <> coalesce(cardinality(p_attempts), 0) THEN
    RAISE EXCEPTION 'file_names_release: each row needs the queue time and the attempts of its claim' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- The caller's own claims only, by queue time and attempts together. An
  -- entry a writer is queueing again is skipped: it comes back unclaimed anyway.
  UPDATE public.file_names_unread AS u
     SET claimed_until = NULL,
         claimed_large = false
    FROM (SELECT l.place, l.row_id FROM public.file_names_unread AS l
            JOIN unnest(p_row_ids, p_queued_ats, p_attempts) AS c(row_id, queued_at, attempts)
              ON c.row_id = l.row_id AND c.queued_at = l.queued_at AND c.attempts = l.attempts
           WHERE l.place = p_place AND NOT l.too_large
           ORDER BY l.row_id
             FOR UPDATE OF l SKIP LOCKED) AS r
   WHERE u.place = r.place AND u.row_id = r.row_id;
  GET DIAGNOSTICS v_released = ROW_COUNT;
  RETURN v_released;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.file_names_release(text, uuid[], timestamptz[], integer[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_release(text, uuid[], timestamptz[], integer[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_release(text, uuid[], timestamptz[], integer[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_release(text, uuid[], timestamptz[], integer[]) TO service_role;
