-- 893 — A claim is handed back once (decided 2026-12-01).
--
-- `file_names_release` (890) names each row by its claim's queue time and
-- attempts, and a release leaves both as they were (by design: the next
-- claim counts one more). So the same claim, released again after the first
-- release committed, still matched the row and was counted again: two
-- releases of one claim answered 1 each when they did not overlap (they gave
-- 1 in all only when they did, through SKIP LOCKED). Nothing was ever wrong
-- in the data (a released row is unclaimed either way, and a new claim has
-- one attempt more, so it never matches the old token), but the answer
-- "how many rows it let go" counted a row it had not let go.
--
-- Now only a row still claimed is released (`claimed_until IS NOT NULL`):
-- a second release of the same claim finds it unclaimed and answers 0,
-- whether it races the first or comes after it. A claim whose lease has run
-- out but that no one has taken since is still the caller's and is still let
-- go (its `claimed_until` is in the past, not NULL), as before. Everything
-- else is 890's function unchanged: the signature, SECURITY DEFINER, the
-- empty search_path, SKIP LOCKED on an entry a writer holds, no large-row
-- lock, and the grants (service role only).
--
-- Safe to re-run.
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
  -- The caller's own claims only, by queue time and attempts together, and
  -- only while still claimed: a claim already handed back is not counted
  -- again. An entry a writer is queueing again is skipped: it comes back
  -- unclaimed anyway.
  UPDATE public.file_names_unread AS u
     SET claimed_until = NULL,
         claimed_large = false
    FROM (SELECT l.place, l.row_id FROM public.file_names_unread AS l
            JOIN unnest(p_row_ids, p_queued_ats, p_attempts) AS c(row_id, queued_at, attempts)
              ON c.row_id = l.row_id AND c.queued_at = l.queued_at AND c.attempts = l.attempts
           WHERE l.place = p_place AND NOT l.too_large AND l.claimed_until IS NOT NULL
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
