-- ============================================================================
-- 949 — First Remake on us: a failed first run is given back only when the
--       run was expected under the offer's price ceiling
-- ============================================================================
-- 948 gives a failed first Video Remake run back to the account whole: every
-- charge of it, at most `first_remake_failed_run_return_limit()` times. It
-- asked nothing about the run's price. But the offer is taken by the account's
-- first run at ANY price when its own credits pay for all of it (a cover of
-- 0), so a first run far above what the offer covers, failed, was given back
-- whole too, up to the limit.
--
-- The rule now (decided 2026-12-13): the return applies only to a run whose
-- expected price is below `first_remake_price_ceiling()`, the one number the
-- offer's cover is held to. A failed first run expected at or above it keeps
-- what its finished steps cost, as any run. The offer's own end is unchanged
-- ('released' or 'used' as 684 decides), and so is everything else of 948.
--
--   * THE EXPECTED PRICE is read where the API reads it: the quote the run
--     was admitted on, recorded on its job at insert
--     (`jobs.input_data.__castSwapQuote`), by the API's own rule
--     (ee/lib/first-remake-offer.ts `recordedExpectedCredits` →
--     `expectedCreditsOf` over `readQuoteRecord`): a version-1 record with a
--     total of 0 or more answers its `expectedCredits` (the "about N" a client
--     shows) when that is a number of 0 or more, else its `totalCredits` (the
--     hold, never below what the run is expected to cost).
--   * A run the offer COVERED with no readable record is held to the quote its
--     cover was sized from (`first_remake_offers.quote_credits`), as the API
--     holds such a run to its whole quote when it grants the cover.
--   * A run the account paid itself with no readable record has no known
--     price: it is NOT given back (a price that cannot be shown to be under
--     the ceiling is not under it).
--   * A run not given back for its price counts nothing toward the limit
--     (only a return of more than 0 does, as before), and is decided once,
--     like every other outcome.
--
-- The function answers two more outcomes, 'over_ceiling' and 'price_unknown',
-- and two more figures, `price_ceiling` and `expected_credits`.
-- Re-running this file is a no-op.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The run's expected price, from the quote its job recorded.
-- ---------------------------------------------------------------------------
-- NULL when the job is gone or has no readable record. Each figure is read
-- only once it is known to be a JSON number (a cast is never reached for
-- anything else), so a malformed record answers NULL, never an error.
CREATE OR REPLACE FUNCTION public.first_remake_run_expected_credits(p_job_id uuid)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_quote jsonb;
  v_figure numeric;
BEGIN
  IF p_job_id IS NULL THEN RETURN NULL; END IF;
  SELECT j.input_data->'__castSwapQuote' INTO v_quote FROM jobs j WHERE j.id = p_job_id;
  IF v_quote IS NULL OR jsonb_typeof(v_quote) <> 'object' THEN RETURN NULL; END IF;

  -- A record of another version is none.
  IF jsonb_typeof(v_quote->'v') IS DISTINCT FROM 'number' THEN RETURN NULL; END IF;
  IF (v_quote->>'v')::numeric <> 1 THEN RETURN NULL; END IF;

  -- Nor is one without a total of 0 or more.
  IF jsonb_typeof(v_quote->'totalCredits') IS DISTINCT FROM 'number' THEN RETURN NULL; END IF;
  IF (v_quote->>'totalCredits')::numeric < 0 THEN RETURN NULL; END IF;

  IF jsonb_typeof(v_quote->'expectedCredits') = 'number' THEN
    v_figure := (v_quote->>'expectedCredits')::numeric;
    IF v_figure >= 0 THEN RETURN v_figure; END IF;
  END IF;
  RETURN (v_quote->>'totalCredits')::numeric;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. The failed run's return (948's, with the price rule).
-- ---------------------------------------------------------------------------
-- Decides, once, whether the ended offer's run is given back, and gives it
-- back. Answers { outcome, credits, limit, returns_before, price_ceiling,
-- expected_credits }: outcome 'returned', 'not_failed' (the run completed,
-- was cancelled, or is gone), 'holds_open' (a recorded hold is still
-- reserved: ended by the sweep's auto-end), 'price_unknown' (the account paid
-- the run itself and its job has no readable quote), 'over_ceiling' (the run
-- was expected at or above the price ceiling), 'limit' (the account's returns
-- are used up, or the setting is 0), 'decided' (already decided: nothing
-- more), 'running' (the offer has not ended) or 'none'.
CREATE OR REPLACE FUNCTION public.first_remake_return_failed_run(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid;
  v_offer first_remake_offers%ROWTYPE;
  v_job_status text;
  v_limit integer;
  v_count integer;
  v_why text;
  v_log RECORD;
  v_answer text;
  v_returned integer := 0;
  v_jobs uuid[] := '{}';
  v_ceiling integer;
  v_expected numeric;
BEGIN
  SELECT user_id INTO v_user FROM first_remake_offers WHERE id = p_offer_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'none'); END IF;

  -- Profile, then the offer row (684's lock order). Every return of the
  -- account waits here for the one before it, so the count below is exact.
  PERFORM 1 FROM profiles WHERE id = v_user FOR UPDATE;
  SELECT * INTO v_offer FROM first_remake_offers WHERE id = p_offer_id FOR UPDATE;
  IF v_offer.status = 'in_use' THEN RETURN jsonb_build_object('outcome', 'running'); END IF;
  IF v_offer.return_decided_at IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'decided', 'credits', coalesce(v_offer.returned_credits, 0));
  END IF;

  IF v_offer.job_id IS NOT NULL THEN
    SELECT status INTO v_job_status FROM jobs WHERE id = v_offer.job_id;
  END IF;
  v_limit := first_remake_failed_run_return_limit();
  SELECT count(*)::integer INTO v_count FROM first_remake_offers
   WHERE user_id = v_user AND returned_credits > 0 AND id <> p_offer_id;

  -- 949: the run's expected price, held to the offer's price ceiling. A run
  -- the offer covered was admitted under it; its quote stands in when its job
  -- has no readable record (as the API holds such a run to its whole quote).
  v_ceiling := first_remake_price_ceiling();
  v_expected := coalesce(first_remake_run_expected_credits(v_offer.job_id), v_offer.quote_credits);

  v_why := CASE
    WHEN v_job_status IS DISTINCT FROM 'failed' THEN 'not_failed'
    WHEN EXISTS (SELECT 1 FROM usage_logs u WHERE u.id = ANY(v_offer.hold_ids) AND u.status = 'reserved') THEN 'holds_open'
    WHEN v_expected IS NULL THEN 'price_unknown'
    WHEN v_expected >= v_ceiling THEN 'over_ceiling'
    WHEN v_count >= v_limit THEN 'limit'
  END;

  IF v_why IS NULL THEN
    -- The run's charges, locked in id order before any moves.
    PERFORM 1 FROM usage_logs WHERE id = ANY(v_offer.hold_ids) ORDER BY id FOR UPDATE;
    FOR v_log IN
      SELECT u.id, u.action, u.metadata, coalesce(u.job_id, s.job_id) AS job_id, (s.usage_log_id IS NOT NULL) AS side,
             coalesce(u.credits_charged, u.credits_used, 0) AS charged
        FROM usage_logs u
        LEFT JOIN llm_side_holds s ON s.usage_log_id = u.id
       WHERE u.id = ANY(v_offer.hold_ids) AND u.status = 'committed'
         AND u.user_id = v_user AND u.workspace_id IS NULL
       ORDER BY u.id
    LOOP
      IF coalesce((v_log.metadata->>'external_wallet')::boolean, false) THEN
        CONTINUE;
      END IF;
      IF v_log.charged - LEAST(v_log.charged, coalesce((v_log.metadata->>'cover_charged')::integer, 0)) > 0 THEN
        -- The account paid part of it: back to the pools it came from (the
        -- cover's share goes nowhere: the offer has ended), with its line.
        v_answer := reverse_settled_llm_charge(v_log.id, v_log.job_id, 'first_remake_return',
          'First Remake on us, the run failed: refunded job ' || coalesce(v_log.job_id::text, '') || ': ' || coalesce(v_log.action, 'generate'));
        IF v_answer <> 'refunded' THEN CONTINUE; END IF;
        v_returned := v_returned + coalesce((SELECT (metadata->'first_remake_return'->>'credits')::integer FROM usage_logs WHERE id = v_log.id), 0);
      ELSE
        -- The cover paid all of it: the account was charged nothing, and
        -- nothing moves. It reads refunded with the rest, so the run's charge
        -- reads 0.
        UPDATE usage_logs
           SET status = 'refunded',
               metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('first_remake_return', jsonb_build_object('credits', 0, 'at', now()))
         WHERE id = v_log.id AND status = 'committed';
      END IF;
      IF v_log.side THEN
        UPDATE llm_side_holds SET outcome = 'refunded', closed_at = coalesce(closed_at, now()), settled_at = coalesce(settled_at, now())
         WHERE usage_log_id = v_log.id;
      END IF;
      IF v_log.job_id IS NOT NULL THEN v_jobs := array_append(v_jobs, v_log.job_id); END IF;
    END LOOP;

    -- Every job of the run left with nothing charged reads so (as 900's
    -- release). Not `billing_force_refund`: no hold of the run is open here,
    -- and that flag would settle at 0 a hold the job made were it ever run
    -- again; the audit knows the return by its marker.
    UPDATE jobs j SET credits_actual = 0
     WHERE j.id = ANY(array_append(v_jobs, v_offer.job_id))
       AND j.credits_actual IS DISTINCT FROM 0
       AND NOT EXISTS (
         SELECT 1 FROM usage_logs u
          LEFT JOIN llm_side_holds s ON s.usage_log_id = u.id
          WHERE (u.job_id = j.id OR u.id = j.usage_log_id OR s.job_id = j.id)
            AND u.status IN ('reserved', 'committed'));
  END IF;

  UPDATE first_remake_offers SET return_decided_at = now(), returned_credits = v_returned WHERE id = p_offer_id;
  RETURN jsonb_build_object('outcome', coalesce(v_why, 'returned'), 'credits', v_returned,
                            'limit', v_limit, 'returns_before', v_count,
                            'price_ceiling', v_ceiling, 'expected_credits', v_expected);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Server only.
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.first_remake_run_expected_credits(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.first_remake_return_failed_run(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.first_remake_return_failed_run(uuid) TO service_role;
