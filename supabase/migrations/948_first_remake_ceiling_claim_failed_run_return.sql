-- ============================================================================
-- 948 — First Remake on us: a price ceiling, "needs_claim", and a failed
--       first run that costs the account nothing (a limited number of times)
-- ============================================================================
-- Three rules on top of 684 (decided 2026-12-13):
--
-- 1. THE PRICE CEILING. The offer covers a run only when its expected price
--    (the estimate's `expectedCredits`, the "about N" a client shows) is below
--    `first_remake_price_ceiling()`. The decision is the API's (it reads the
--    quote: ee/lib/first-remake-offer.ts `firstRemakeRunCovered`, at the
--    estimate and at the run's fee reservation); the number lives here, once,
--    and reaches it through `first_remake_offer_status`. A database without
--    this migration answers no ceiling, and the API applies none: before it
--    lands the offer behaves exactly as before.
--
-- 2. "needs_claim". An account that would get the offer but has not claimed
--    its signup credits yet (`profiles.free_grant_state = 'unclaimed'`) reads
--    'needs_claim' instead of 'not_eligible'. It is computed from the same
--    facts as `first_remake_never_paid`, which is now "no purchase on record"
--    (`first_remake_no_purchase`) AND the grant made — so the two cannot
--    drift. Every caller that takes or grants the offer asks for 'available',
--    so 'needs_claim' takes nothing, exactly like 'not_eligible'.
--
-- 3. A FAILED FIRST RUN COSTS THE ACCOUNT NOTHING. When the run that took the
--    offer ends `failed`, everything the ACCOUNT was charged in it — every
--    hold the offer recorded (`hold_ids`: the run job's fee, its steps, its
--    LLM side holds), committed — goes back to the pools it came from
--    (`reverse_settled_llm_charge`, marker `first_remake_return`, one `refund`
--    ledger line per charge, no top-up grant: a refund returns credits as if
--    never spent). The offer's own rule is unchanged: it ends 'released' (the
--    account may run its first Remake again) or 'used' exactly as 684 decides,
--    and what the cover paid stays the offer's (it goes nowhere).
--      * At most `first_remake_failed_run_return_limit()` returns per account
--        (app setting `first_remake_failed_run_returns`, default 3, 0 = off).
--        Past it, a failed run keeps what its finished steps cost, as before.
--      * A run the person CANCELLED is not returned: stopping a run after its
--        paid steps finished must not make those steps free.
--      * Decided once per offer, under the account's profile lock (the lock
--        every reserve, settle and offer path takes first), recorded on the
--        offer (`return_decided_at`, `returned_credits`): a repeated end, a
--        redelivered status write or a resumed job changes nothing, and the
--        count of earlier returns is exact.
--      * Decided at COMMIT of the transaction that ended the offer (a
--        DEFERRABLE constraint trigger): the settle that ends an offer can
--        still be writing its charge then — `commit_credits_metered` collects
--        a metered overrun AFTER the status flip that fires 684's trigger — so
--        a return made inside that trigger would give back a charge the
--        overrun is then added to. At commit, every charge of the transaction
--        is final. A return that raises there is caught (the settlement it
--        follows still commits), noted on the offer for the sweep's alert, and
--        decided again by the sweep.
--      * Only a run whose every recorded hold has settled is returned (never
--        the sweep's auto-end of an offer whose hold is still out).
--    A client tells a returned run by its job: `credits_charged` reads 0 and
--    `credit_status` 'refunded' (every hold of it reads refunded).
--
-- Lock order everywhere (684): profiles, THEN the offer row, then usage logs.
-- Re-running this file is a no-op.
-- ============================================================================

-- The table is small, and every run's reserve reads it: do not queue the
-- platform's reserves behind a long wait for its lock. A failed run of this
-- file is simply run again.
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. What the return records on the offer.
-- ---------------------------------------------------------------------------
-- `return_decided_at`: when the failed-run return was decided for this offer
-- (returned or not); NULL while undecided. `returned_credits`: what it gave
-- back to the account's pools (0 when nothing). Only a return of more than 0
-- counts toward the limit.
ALTER TABLE public.first_remake_offers ADD COLUMN IF NOT EXISTS returned_credits integer;
ALTER TABLE public.first_remake_offers DROP CONSTRAINT IF EXISTS first_remake_offers_returned_credits_check;
ALTER TABLE public.first_remake_offers ADD CONSTRAINT first_remake_offers_returned_credits_check
  CHECK (returned_credits IS NULL OR returned_credits >= 0);

-- Every offer that ended before this file is decided, with nothing: the new
-- rule never reaches back to a run that ended under the old one. Only when the
-- column is first added, so a second run of this file never decides an offer
-- the sweep has still to decide.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'first_remake_offers' AND column_name = 'return_decided_at'
  ) THEN
    ALTER TABLE public.first_remake_offers ADD COLUMN IF NOT EXISTS return_decided_at timestamptz;
    UPDATE public.first_remake_offers
       SET return_decided_at = coalesce(settled_at, now()), returned_credits = 0
     WHERE status <> 'in_use';
  END IF;
END $$;

-- The count of an account's returns, and the sweep's undecided offers.
CREATE INDEX IF NOT EXISTS first_remake_offers_returned
  ON public.first_remake_offers (user_id) WHERE returned_credits > 0;
CREATE INDEX IF NOT EXISTS first_remake_offers_return_undecided
  ON public.first_remake_offers (created_at) WHERE return_decided_at IS NULL AND status <> 'in_use';

COMMENT ON COLUMN public.first_remake_offers.return_decided_at IS
  'When the failed-run return was decided for this offer (948); NULL while undecided.';
COMMENT ON COLUMN public.first_remake_offers.returned_credits IS
  'Credits the failed-run return gave back to the account''s pools (948); 0 when none.';

-- ---------------------------------------------------------------------------
-- 2. The two numbers.
-- ---------------------------------------------------------------------------
-- THE PRICE CEILING: the offer covers a run only when its expected price is
-- below this many credits. It also bounds what the offer can cover in one run:
-- only a run expected under it is covered, so the cover is at most that run's
-- quote less the balance. Read by the API through first_remake_offer_status.
CREATE OR REPLACE FUNCTION public.first_remake_price_ceiling()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT 800;
$$;

-- How many failed first runs of one account may be given back whole: the app
-- setting `first_remake_failed_run_returns` (a whole number 0–1000, as a JSON
-- number or a numeric string; 0 turns the return off), else 3. Read here only
-- (the trigger that decides cannot take it as an argument): no copy anywhere.
CREATE OR REPLACE FUNCTION public.first_remake_failed_run_return_limit()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN jsonb_typeof(s.value) = 'number' AND (s.value #>> '{}') ~ '^[0-9]{1,4}$'
           AND (s.value #>> '{}')::integer <= 1000 THEN (s.value #>> '{}')::integer
      WHEN jsonb_typeof(s.value) = 'string' AND btrim(s.value #>> '{}') ~ '^[0-9]{1,4}$'
           AND btrim(s.value #>> '{}')::integer <= 1000 THEN btrim(s.value #>> '{}')::integer
    END
    FROM app_settings s WHERE s.key = 'first_remake_failed_run_returns'
  ), 3);
$$;

-- ---------------------------------------------------------------------------
-- 3. Never paid = no purchase on record AND the signup grant made.
-- ---------------------------------------------------------------------------
-- 684's facts, minus the grant: a paid transaction (a top-up or a subscription
-- invoice, refunded or not), a legacy completed credit purchase, top-up
-- credits ever bought, a paid tier, or a credit purchase in the ledger. A free
-- TRIAL is not a purchase (its plan grant writes no paid transaction); a trial
-- that converted to paid is (its first invoice is one).
CREATE OR REPLACE FUNCTION public.first_remake_no_purchase(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.id = p_user_id
        AND COALESCE(p.lifetime_topup_credits, 0) = 0
        AND COALESCE(p.tier, 'free') = 'free'
        AND COALESCE(p.subscription_tier, 'free') = 'free'
    )
    AND NOT EXISTS (
      SELECT 1 FROM transactions t
      WHERE t.user_id = p_user_id
        AND t.amount_usd > 0
        AND COALESCE(t.status, 'completed') NOT IN ('pending', 'failed')
    )
    AND NOT EXISTS (
      SELECT 1 FROM credit_purchases c WHERE c.user_id = p_user_id AND c.status = 'completed'
    )
    AND NOT EXISTS (
      SELECT 1 FROM credit_transactions ct
      WHERE ct.user_id = p_user_id
        -- Credit purchases only: a plan's grant rows (subscription_created /
        -- renewal) are also written for a trial, whose paid invoice, if any,
        -- is the transactions row above.
        AND ct.source IN ('one_time_purchase', 'org_purchase', 'purchase', 'topup')
    );
$$;

-- 684's rule, unchanged in what it answers: no purchase on record, and the
-- signup grant was made (`free_grant_state = 'granted'`) — an account the
-- signup signals withheld it from gets no offer either.
CREATE OR REPLACE FUNCTION public.first_remake_never_paid(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT first_remake_no_purchase(p_user_id)
     AND EXISTS (SELECT 1 FROM profiles p WHERE p.id = p_user_id AND p.free_grant_state = 'granted');
$$;

-- 'in_use' (a run holds it), 'needs_claim' (it would be 'available' once the
-- signup credits are claimed), 'not_eligible' (a purchase on record, or the
-- grant withheld), 'used', or 'available'. Only 'available' may be taken.
CREATE OR REPLACE FUNCTION public.first_remake_offer_state(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM first_remake_offers WHERE user_id = p_user_id AND status = 'in_use') THEN
    RETURN 'in_use';
  END IF;
  IF NOT first_remake_never_paid(p_user_id) THEN
    -- Every fact of never-paid but the grant, which is still to be claimed.
    IF first_remake_no_purchase(p_user_id)
       AND EXISTS (SELECT 1 FROM profiles p WHERE p.id = p_user_id AND p.free_grant_state = 'unclaimed')
       AND NOT EXISTS (SELECT 1 FROM first_remake_offers WHERE user_id = p_user_id AND status = 'used') THEN
      RETURN 'needs_claim';
    END IF;
    RETURN 'not_eligible';
  END IF;
  IF EXISTS (SELECT 1 FROM first_remake_offers WHERE user_id = p_user_id AND status = 'used') THEN
    RETURN 'used';
  END IF;
  RETURN 'available';
END;
$$;

-- What the API reads in one call: the state, the spendable balance, and the
-- price ceiling (its presence is what turns the ceiling on in the API).
CREATE OR REPLACE FUNCTION public.first_remake_offer_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'state', first_remake_offer_state(p_user_id),
    'balance', COALESCE((SELECT COALESCE(subscription_credits, 0) + COALESCE(topup_credits, 0) FROM profiles WHERE id = p_user_id), 0),
    'price_ceiling', first_remake_price_ceiling()
  );
$$;

-- ---------------------------------------------------------------------------
-- 4. The failed run's return.
-- ---------------------------------------------------------------------------
-- Decides, once, whether the ended offer's run is given back, and gives it
-- back. Answers { outcome, credits, limit, returns_before }: outcome
-- 'returned', 'not_failed' (the run completed, was cancelled, or is gone),
-- 'holds_open' (a recorded hold is still reserved: ended by the sweep's
-- auto-end), 'limit' (the account's returns are used up, or the setting is
-- 0), 'decided' (already decided: nothing more), 'running' (the offer has not
-- ended) or 'none'.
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

  v_why := CASE
    WHEN v_job_status IS DISTINCT FROM 'failed' THEN 'not_failed'
    WHEN EXISTS (SELECT 1 FROM usage_logs u WHERE u.id = ANY(v_offer.hold_ids) AND u.status = 'reserved') THEN 'holds_open'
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
                            'limit', v_limit, 'returns_before', v_count);
END;
$$;

-- At COMMIT of the transaction that ended an offer: its return, decided. A
-- raise never fails that commit (the settlement it follows stays): it is
-- noted on the offer for the sweep, which alerts on it and decides again.
CREATE OR REPLACE FUNCTION public.first_remake_offer_on_ended()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  BEGIN
    PERFORM first_remake_return_failed_run(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[first-remake] the failed-run return of offer % failed: %', NEW.id, SQLERRM;
    BEGIN
      PERFORM first_remake_offer_note_error(NEW.id, 'return: ' || SQLERRM);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[first-remake] noting the return error of offer % failed: %', NEW.id, SQLERRM;
    END;
  END;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS first_remake_offer_ended ON public.first_remake_offers;
CREATE CONSTRAINT TRIGGER first_remake_offer_ended
  AFTER UPDATE OF status ON public.first_remake_offers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD.status = 'in_use' AND NEW.status IS DISTINCT FROM 'in_use')
  EXECUTE FUNCTION public.first_remake_offer_on_ended();

-- ---------------------------------------------------------------------------
-- 5. The sweep (684's, verbatim) decides again a return that raised.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sweep_first_remake_offers()
RETURNS TABLE (offer_id uuid, user_id uuid, job_id uuid, status text, reason text, detail text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT o.id FROM first_remake_offers o WHERE o.status = 'in_use' ORDER BY o.created_at LOOP
    BEGIN
      PERFORM finalize_first_remake_offer_row(v_id, false);
      -- AUTO-END: still in use 24 hours after its run ended (a hold that never
      -- settles): ended by the job's status, without waiting for that hold.
      IF EXISTS (
        SELECT 1 FROM first_remake_offers o
        WHERE o.id = v_id AND o.status = 'in_use'
          AND (o.run_ended_at < now() - interval '24 hours'
               OR (o.job_id IS NULL AND o.created_at < now() - interval '24 hours'))
      ) THEN
        PERFORM finalize_first_remake_offer_row(v_id, false, true);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[first-remake] sweep finalize of offer % failed: %', v_id, SQLERRM;
      PERFORM first_remake_offer_note_error(v_id, SQLERRM);
    END;
  END LOOP;

  -- 948: an ended offer whose failed-run return was never decided (its
  -- decision at the end raised, and was noted): decided now.
  FOR v_id IN
    SELECT o.id FROM first_remake_offers o
     WHERE o.return_decided_at IS NULL AND o.status <> 'in_use'
     ORDER BY o.created_at
     LIMIT 200
  LOOP
    BEGIN
      PERFORM first_remake_return_failed_run(v_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[first-remake] sweep return of offer % failed: %', v_id, SQLERRM;
      PERFORM first_remake_offer_note_error(v_id, 'return: ' || SQLERRM);
    END;
  END LOOP;

  RETURN QUERY
  UPDATE first_remake_offers o
  SET finalize_error_alerted_at = now()
  WHERE o.finalize_error IS NOT NULL AND o.finalize_error_alerted_at IS NULL
  RETURNING o.id, o.user_id, o.job_id, o.status, 'finalize_error'::text, o.finalize_error;

  -- An orphaned hold (see first_remake_release_orphan_holds): alerted with the
  -- in-use-too-long alert below (the offer waits for it), never refunded here.
  RETURN QUERY
  UPDATE first_remake_offers o
  SET stale_alerted_at = now()
  WHERE o.status = 'in_use' AND o.created_at < now() - interval '6 hours' AND o.stale_alerted_at IS NULL
  RETURNING o.id, o.user_id, o.job_id, o.status, 'in_use_too_long'::text,
    ('cover remaining ' || o.cover_remaining || ', orphaned holds ' || (
      SELECT count(*) FROM usage_logs u LEFT JOIN llm_side_holds h ON h.usage_log_id = u.id
      WHERE u.id = ANY(o.hold_ids) AND u.status = 'reserved'
        AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = COALESCE(u.job_id, h.job_id))))::text;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Server only (684's list for the functions replaced here, and the new).
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.first_remake_price_ceiling() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.first_remake_failed_run_return_limit() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.first_remake_no_purchase(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.first_remake_never_paid(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.first_remake_offer_state(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.first_remake_offer_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.first_remake_return_failed_run(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.first_remake_offer_on_ended() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sweep_first_remake_offers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.first_remake_offer_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.first_remake_return_failed_run(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.sweep_first_remake_offers() TO service_role;
