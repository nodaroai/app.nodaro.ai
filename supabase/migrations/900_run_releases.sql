-- 900: a run that came back unchanged is given back whole.
--
-- A private plugin's run can find that the result it made is the clip it was
-- sent (Video Remake's copy guard on a trend run). Such a run tells the person
-- they were not charged, so every charge of the run goes back: the run's own
-- fee and every step it made as a child job (reference pictures, labels, mask,
-- depth, composite, audio split, renders), each a usage log of its own that is
-- usually SETTLED before the run decides. `refund_credits` gives back an open
-- hold only; a settled charge is given back by `reverse_settled_llm_charge`
-- (554, payer-aware, and the First Remake cover's share back to the cover since
-- 684), which writes the refund line the person's history shows beside the
-- charge.
--
--   run_releases           the plugin's request to release its run (asked while
--                          the run still runs), and what became of it. The host
--                          carries it out once the run is COMPLETED with its
--                          `output_data.unchanged` mark; a sweep finishes one a
--                          crash left half done.
--   release_unchanged_run  gives back every charge of the run's job tree,
--                          exactly once per usage log, in one transaction.
--
-- Server only. Re-running this file is a no-op.

-- ---------------------------------------------------------------------------
-- 1. The request, one row per run.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.run_releases (
  job_id      uuid PRIMARY KEY REFERENCES public.jobs(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL,
  -- The plugin's words (a short fixed reason such as `copy_unchanged`).
  reason      text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  -- The install that asked (staging and production share this database): its
  -- own sweep finishes it.
  runtime_env text,
  asked_at    timestamptz NOT NULL DEFAULT now(),
  -- How it ended: `released` (every charge of the run given back), `partial`
  -- (given back but for charges on an external wallet, alerted), `refused`
  -- (the run completed without its unchanged mark, or is not a run), or
  -- `not_completed` (the run failed or was cancelled: its own failure path
  -- settles it). NULL while open.
  outcome     text CHECK (outcome IS NULL OR outcome IN ('released', 'partial', 'refused', 'not_completed')),
  -- The last answer of release_unchanged_run.
  result      jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
  attempts    integer NOT NULL DEFAULT 0,
  last_error  text,
  alerted_at  timestamptz,
  closed_at   timestamptz
);

CREATE INDEX IF NOT EXISTS run_releases_open ON public.run_releases (asked_at) WHERE closed_at IS NULL;

ALTER TABLE public.run_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.run_releases FROM PUBLIC;
REVOKE ALL ON TABLE public.run_releases FROM anon;
REVOKE ALL ON TABLE public.run_releases FROM authenticated;
GRANT ALL ON TABLE public.run_releases TO service_role;

COMMENT ON TABLE public.run_releases IS
  'A plugin run''s request to give back every charge of its run when it comes back unchanged (900). Server-only.';

-- ---------------------------------------------------------------------------
-- 2. release_unchanged_run — every charge of a run that came back unchanged.
--
--    Only a ROOT job (no parent) that is `completed` with its unchanged mark
--    (`output_data.unchanged`: an object, or `true`); anything else is refused
--    and nothing moves. The run's tree is the job and its descendants by
--    `parent_job_id` (5 levels, as every other reader of a run's steps). Its
--    charges are every usage log of the tree (by `job_id`, by the jobs'
--    `usage_log_id`, and the LLM side holds of its jobs) that is the run
--    owner's (the payer may be another account: `on_behalf_of`) and was made
--    before the run completed — a later job that names the run (a Full
--    Quality) is never touched. Locked up front, in id order, then each:
--      * committed  -> reversed (reverse_settled_llm_charge, marker
--                      `run_release`, a refund line naming its job);
--      * reserved   -> refunded (refund_credits), marked `run_release`; a
--                      step still running then completes uncharged. A managed
--                      (`job-once`) hold is settled by its own settlement, at
--                      0 (its job marked `billing_force_refund`); one whose
--                      job still runs is settled at 0 when that job ends;
--      * refunded   -> nothing (a repeat, or another path gave it back);
--      * an external-wallet row is not reversed here: counted `unsupported`.
--    A side hold given back is closed and marked refunded on its own row. Every
--    job of the tree left with nothing charged reads `credits_actual` 0 and
--    `billing_force_refund` (a deliberate refund to the credit audit).
--
--    THE FIRST REMAKE OFFER the run took (684) is given back with it: the
--    account keeps its free first remake (`released`), unless another of its
--    Video Remake runs completed meanwhile (the offer's own rule). What the
--    cover paid, already in the ledger, is offset by a line of its own.
--
--    Answers { outcome: 'released', reversed, refunded, credits, unsupported,
--    live, open, offer } — `live`: jobs of the tree still in flight, `open`:
--    logs still reserved or committed after the pass (0 and 0 = finished),
--    `offer`: what became of the offer ('released', 'kept_used' or 'none') —
--    or { outcome: 'refused', why } / { outcome: 'not_found' }.
--
--    Lock order: the run's job, its tree's jobs by id, its logs by id (391: the
--    job first, then the log), then profiles, then the offer row (684).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.release_unchanged_run(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_tree uuid[];
  v_logs uuid[];
  v_log RECORD;
  v_answer text;
  v_reversed integer := 0;
  v_refunded integer := 0;
  v_credits integer := 0;
  v_unsupported integer := 0;
  v_live integer;
  v_open integer;
  v_before integer;
  v_job_status text;
  v_offer public.first_remake_offers%ROWTYPE;
  v_offer_outcome text := 'none';
  v_balance integer;
BEGIN
  IF p_job_id IS NULL THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF v_job.parent_job_id IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'refused', 'why', 'not_a_run');
  END IF;
  IF v_job.status IS DISTINCT FROM 'completed' THEN
    RETURN jsonb_build_object('outcome', 'refused', 'why', 'not_completed', 'status', v_job.status);
  END IF;
  -- The mark as every reader reads it: an object (its sentence), or `true`.
  IF jsonb_typeof(v_job.output_data->'unchanged') IS DISTINCT FROM 'object'
     AND v_job.output_data->'unchanged' IS DISTINCT FROM 'true'::jsonb THEN
    RETURN jsonb_build_object('outcome', 'refused', 'why', 'not_unchanged');
  END IF;

  WITH RECURSIVE tree(id, depth) AS (
    SELECT p_job_id, 0
    UNION
    SELECT j.id, t.depth + 1 FROM public.jobs j JOIN tree t ON j.parent_job_id = t.id WHERE t.depth < 5
  )
  SELECT array_agg(DISTINCT id) INTO v_tree FROM tree;
  PERFORM 1 FROM public.jobs WHERE id = ANY(v_tree) AND id <> p_job_id ORDER BY id FOR UPDATE;

  SELECT coalesce(array_agg(DISTINCT u.id), '{}') INTO v_logs
    FROM public.usage_logs u
    LEFT JOIN public.llm_side_holds s ON s.usage_log_id = u.id
   WHERE (u.job_id = ANY(v_tree)
          OR u.id IN (SELECT usage_log_id FROM public.jobs WHERE id = ANY(v_tree) AND usage_log_id IS NOT NULL)
          OR s.job_id = ANY(v_tree))
     AND coalesce(u.on_behalf_of, u.user_id) = v_job.user_id
     AND u.created_at <= coalesce(v_job.completed_at, now());
  PERFORM 1 FROM public.usage_logs WHERE id = ANY(v_logs) ORDER BY id FOR UPDATE;

  FOR v_log IN
    SELECT u.id, u.status, u.action, u.credits_used, u.metadata,
           coalesce(u.job_id, s.job_id) AS job_id, (s.usage_log_id IS NOT NULL) AS side
      FROM public.usage_logs u
      LEFT JOIN public.llm_side_holds s ON s.usage_log_id = u.id
     WHERE u.id = ANY(v_logs)
     ORDER BY u.id
  LOOP
    IF coalesce((v_log.metadata->>'external_wallet')::boolean, false) AND v_log.status IN ('reserved', 'committed') THEN
      v_unsupported := v_unsupported + 1;
      CONTINUE;
    END IF;
    IF v_log.status = 'committed' THEN
      v_answer := public.reverse_settled_llm_charge(v_log.id, v_log.job_id, 'run_release',
        'Refunded job ' || coalesce(v_log.job_id::text, '') || ': ' || coalesce(v_log.action, 'generate'));
      IF v_answer = 'refunded' THEN
        v_reversed := v_reversed + 1;
        v_credits := v_credits + coalesce((SELECT (metadata->'run_release'->>'credits')::integer FROM public.usage_logs WHERE id = v_log.id), 0);
        IF v_log.side THEN
          UPDATE public.llm_side_holds SET outcome = 'refunded', closed_at = coalesce(closed_at, now()), settled_at = coalesce(settled_at, now())
           WHERE usage_log_id = v_log.id;
        END IF;
      ELSIF v_answer = 'unsupported' THEN
        v_unsupported := v_unsupported + 1;
      END IF;
    ELSIF v_log.status = 'reserved' THEN
      v_before := GREATEST(coalesce(v_log.credits_used, 0) - coalesce((v_log.metadata->>'from_cover')::integer, 0), 0);
      IF v_log.metadata->>'reservation_mode' = 'job-once' AND v_log.job_id IS NOT NULL THEN
        -- A managed hold settles through its own settlement (393), at 0: a
        -- direct refund would leave it no decision, and its job's own
        -- finalizer would then fail on it.
        UPDATE public.jobs SET billing_force_refund = true WHERE id = v_log.job_id AND billing_force_refund IS DISTINCT FROM true;
        SELECT status INTO v_job_status FROM public.jobs WHERE id = v_log.job_id;
        IF v_job_status IN ('completed', 'failed', 'cancelled') THEN
          BEGIN
            PERFORM public.settle_checkpointed_job_reservation(v_log.id);
          EXCEPTION WHEN OTHERS THEN
            -- No final decision of its own yet (a completed job with no
            -- checkpoint): its decision is written here, at 0, through the
            -- same settlement, so a later replay finds it.
            BEGIN
              PERFORM public.settle_job_reservation(v_log.job_id,
                (SELECT user_id FROM public.jobs WHERE id = v_log.job_id), v_log.id, v_job_status, 0,
                encode(sha256(convert_to('run_release:' || v_log.id::text, 'UTF8')), 'hex'), NULL);
            EXCEPTION WHEN OTHERS THEN
              RAISE WARNING '[run-release] the managed hold % did not settle (%); refunded directly', v_log.id, SQLERRM;
              PERFORM public.refund_credits(v_log.id);
            END;
          END;
        END IF;
      ELSE
        PERFORM public.refund_credits(v_log.id);
      END IF;
      IF (SELECT status FROM public.usage_logs WHERE id = v_log.id) = 'refunded' THEN
        UPDATE public.usage_logs
           SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('run_release', jsonb_build_object('credits', v_before, 'at', now(), 'held', true))
         WHERE id = v_log.id;
        v_refunded := v_refunded + 1;
        v_credits := v_credits + v_before;
        IF v_log.side THEN
          UPDATE public.llm_side_holds SET outcome = 'refunded', closed_at = coalesce(closed_at, now()), settled_at = coalesce(settled_at, now())
           WHERE usage_log_id = v_log.id;
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Every job of the tree with nothing charged reads so.
  UPDATE public.jobs j SET credits_actual = 0, billing_force_refund = true
   WHERE j.id = ANY(v_tree)
     AND (j.credits_actual IS DISTINCT FROM 0 OR j.billing_force_refund IS DISTINCT FROM true)
     AND NOT EXISTS (
       SELECT 1 FROM public.usage_logs u
        LEFT JOIN public.llm_side_holds s ON s.usage_log_id = u.id
        WHERE (u.job_id = j.id OR u.id = j.usage_log_id OR s.job_id = j.id)
          AND u.status IN ('reserved', 'committed'));

  -- The First Remake offer the run took: given back with the run (profile,
  -- then the offer row: 684's lock order).
  IF v_job.workspace_id IS NULL AND EXISTS (SELECT 1 FROM public.first_remake_offers WHERE job_id = p_job_id) THEN
    SELECT coalesce(subscription_credits, 0) + coalesce(topup_credits, 0) INTO v_balance
      FROM public.profiles WHERE id = v_job.user_id FOR UPDATE;
    SELECT * INTO v_offer FROM public.first_remake_offers WHERE job_id = p_job_id FOR UPDATE;
    IF v_offer.status = 'released' THEN
      v_offer_outcome := 'released';
    ELSIF v_offer.other_run_completed THEN
      v_offer_outcome := 'kept_used';
    ELSE
      -- What the cover paid is in the ledger once the offer ended (684): offset.
      IF v_offer.status = 'used' AND v_offer.cover_spent > 0 THEN
        INSERT INTO public.credit_transactions (user_id, amount, credit_type, source, description, job_id, balance_after)
        VALUES (v_job.user_id, -v_offer.cover_spent, 'subscription', 'first_remake_cover',
                'First Remake on us: given back with the run, which came back unchanged', p_job_id, coalesce(v_balance, 0));
      END IF;
      UPDATE public.first_remake_offers
         SET status = 'released', cover_remaining = 0, cover_spent = 0, settled_credits = 0,
             settled_at = now(), run_ended_at = coalesce(run_ended_at, now())
       WHERE id = v_offer.id;
      v_offer_outcome := 'released';
    END IF;
  END IF;

  SELECT count(*) INTO v_live FROM public.jobs
   WHERE id = ANY(v_tree) AND status IN ('pending', 'queued', 'processing', 'pending_review');
  SELECT count(*) INTO v_open FROM public.usage_logs u
   WHERE u.id = ANY(v_logs)
     AND u.status IN ('reserved', 'committed')
     AND NOT coalesce((u.metadata->>'external_wallet')::boolean, false);

  RETURN jsonb_build_object('outcome', 'released', 'reversed', v_reversed, 'refunded', v_refunded,
    'credits', v_credits, 'unsupported', v_unsupported, 'live', v_live, 'open', v_open,
    'jobs', coalesce(array_length(v_tree, 1), 0), 'offer', v_offer_outcome);
END;
$$;
REVOKE ALL ON FUNCTION public.release_unchanged_run(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_unchanged_run(uuid) TO service_role;
