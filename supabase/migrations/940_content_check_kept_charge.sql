-- 940 — a result the content check blocks keeps its charge (decided 2026-12-09).
--
-- In `enforce`, on a deployment with credits, a job whose RESULT the content
-- check blocks fails as before (its output withheld, its files deleted), but
-- its own charge is kept: it is settled exactly as its completion would have
-- settled it, never above that. A block that comes from the check itself
-- failing, a block in any other mode and a job the platform cannot settle the
-- way its completion would (no completion figures, a step a plugin settles
-- later) are refunded, as before.
--
-- THE MARK, on the job, written by the server alone, in the same
-- compare-and-set that fails the job (`lib/job-policy-gate.ts`):
--   billing_charged_block  the failed job keeps its charge;
--   charged_block_replay   the completion's own settlement inputs (the keys
--                          `HELD_COMMIT_REPLAY_KEYS` names, `lib/job-policy.ts`),
--                          so a settle that a crash interrupted is finished
--                          with the same figures (`lib/content-check-charge.ts`),
--                          and beside them `keptHoldId`: the job's own
--                          reservation, the one hold that decides what came of
--                          the charge (settle, sweep, admin refund, admin list).
-- A deliberate platform refund (`billing_force_refund`) always wins over the
-- mark: every reader below asks for the mark AND NOT that flag. No CHECK holds
-- the two apart on purpose: a run's release (900) sets the refund flag on every
-- job of its tree whose hold is still open, a kept block included, and must not
-- fail for it.
--
-- THE FOUR PLACES that ended a failed job at 0 now read the mark:
--   settle_job_reservation (392)               a kept block settles at its ready
--                                              checkpoint, and only at it: never
--                                              at 0 by a caller that did not keep
--                                              it, never above it;
--   settle_checkpointed_job_reservation (393)  a kept block is charged its ready
--                                              checkpoint; without one it stays
--                                              open (nothing is refunded on a
--                                              guess);
--   commit_video_route_credits (722)           a kept block is charged from its
--                                              route ledger, as a delivered job;
--   queue_completed_video_settlement (722)     a kept block's delivered add-ons
--                                              are recorded on its route ledger,
--                                              as a completion's are, so its
--                                              routed charge is the completion's.
-- Every other job settles exactly as before.
--
-- Columns of their own: private by construction (347 removed table-level
-- SELECT; the REVOKE below states it, as 695 and 723 do), and a client can
-- never insert a marked row (a RESTRICTIVE policy, 723's form). Added bare
-- (a constant default and a nullable column: no rewrite), the CHECK NOT VALID,
-- under a bounded lock_timeout (920's 5 s for a `jobs` ALTER; each migration
-- file is applied in one transaction, so SET LOCAL holds for the whole file).
-- No index: the sweep that finishes an interrupted
-- settle reads its candidates from `content_checks` (a kept block always has its
-- record there), never the mark.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS billing_charged_block boolean NOT NULL DEFAULT false;
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS charged_block_replay jsonb;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.jobs'::regclass AND conname = 'jobs_charged_block_replay_object') THEN
    ALTER TABLE public.jobs ADD CONSTRAINT jobs_charged_block_replay_object
      CHECK (charged_block_replay IS NULL OR jsonb_typeof(charged_block_replay) = 'object') NOT VALID;
  END IF;
END $$;

REVOKE SELECT (billing_charged_block, charged_block_replay), UPDATE (billing_charged_block, charged_block_replay) ON public.jobs FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Server marks a kept charge" ON public.jobs;
CREATE POLICY "Server marks a kept charge" ON public.jobs
  AS RESTRICTIVE FOR INSERT TO anon, authenticated WITH CHECK (billing_charged_block = false AND charged_block_replay IS NULL);

-- A kept charge whose settle has not landed is tried again until it does
-- (decided 2026-12-10): its record keeps when it is next due, how many times it
-- was tried and the last reason it stayed open (a fixed code, never a text).
-- `content_checks` is server-only (916): no client role can read or write these.
ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS charge_retry_at timestamptz;
ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS charge_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS charge_retry_reason text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND conname = 'content_checks_charge_retry_reason') THEN
    ALTER TABLE public.content_checks ADD CONSTRAINT content_checks_charge_retry_reason
      CHECK (charge_retry_reason IS NULL OR charge_retry_reason IN ('settle_not_landed', 'routed_pending', 'read_failed', 'refund_not_landed')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND conname = 'content_checks_charge_attempts') THEN
    ALTER TABLE public.content_checks ADD CONSTRAINT content_checks_charge_attempts CHECK (charge_attempts >= 0) NOT VALID;
  END IF;
END $$;
REVOKE SELECT (charge_retry_at, charge_attempts, charge_retry_reason), INSERT (charge_retry_at, charge_attempts, charge_retry_reason),
  UPDATE (charge_retry_at, charge_attempts, charge_retry_reason) ON public.content_checks FROM PUBLIC, anon, authenticated;
-- History never reads as open kept charges: a result blocked before the mark
-- existed (916 onward) kept no charge, so its record says so. The statement is a
-- function, so the behaviour proof can show what it closes (only a record whose
-- job carries no mark; a kept charge's record is never closed by it) and that a
-- second run changes nothing. Bounded: it touches only enforce result blocks
-- whose record is still open, at most the number of such blocks recorded since
-- 916 (a days-old table; `enforce` is off by default), each a one-row update
-- under this file's 5 s lock_timeout. It takes ROW EXCLUSIVE on content_checks
-- (the checker's inserts go on) and reads jobs without locking them.
CREATE OR REPLACE FUNCTION public.content_check_close_unmarked_blocks()
  RETURNS integer
  LANGUAGE sql
  SECURITY INVOKER
  SET search_path = public, pg_temp
AS $$
  WITH closed AS (
    UPDATE public.content_checks AS c
       SET charge_kept = false
     WHERE c.hook = 'result' AND c.decision = 'blocked' AND c.mode = 'enforce' AND c.charge_kept IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.jobs AS j WHERE j.id = c.job_id AND j.billing_charged_block)
    RETURNING 1
  )
  SELECT count(*)::integer FROM closed
$$;
REVOKE ALL ON FUNCTION public.content_check_close_unmarked_blocks() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_check_close_unmarked_blocks() TO service_role;
SELECT public.content_check_close_unmarked_blocks();

-- The open kept charges the reconcile sweep and Admin → Content Check read, with
-- no time window: only the blocks still waiting on an outcome, never the history.
CREATE INDEX IF NOT EXISTS content_checks_open_kept_charge
  ON public.content_checks (runtime_env, created_at)
  WHERE hook = 'result' AND decision = 'blocked' AND mode = 'enforce' AND charge_kept IS NULL;

COMMENT ON COLUMN public.jobs.billing_charged_block IS
  'Server-only (940): a job whose result the content check blocked keeps its charge. Written only with the failure that blocked it.';
COMMENT ON COLUMN public.jobs.charged_block_replay IS
  'Server-only (940): the completion''s own settlement inputs of a kept block, replayed by its settle.';

-- ---------------------------------------------------------------------------
-- 392, amended: a kept block's failed job settles at its ready checkpoint.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.settle_job_reservation(
  p_job_id UUID, p_user_id UUID, p_usage_log_id UUID,
  p_expected_status TEXT, p_actual_credits INTEGER, p_receipt_hash TEXT,
  p_provider_cost_usd NUMERIC DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_usage public.usage_logs%ROWTYPE;
  v_decision JSONB;
  v_diff INTEGER;
  v_balance INTEGER := 0;
  v_type TEXT;
  v_kept JSONB;
BEGIN
  -- 392's validation, in 392's order and with its codes, before any lock: a failed job is charged nothing,
  -- unless it is a marked job whose blocked result keeps its charge (940; re-checked under the lock below).
  IF p_expected_status IS NULL OR p_expected_status NOT IN ('completed','failed','cancelled')
    OR p_actual_credits IS NULL OR p_actual_credits < 0
    OR (p_expected_status = 'failed' AND p_actual_credits <> 0
      AND NOT EXISTS (SELECT 1 FROM public.jobs AS m WHERE m.id = p_job_id AND m.billing_charged_block AND NOT m.billing_force_refund))
    OR p_receipt_hash IS NULL OR p_receipt_hash !~ '^[a-f0-9]{64}$'
    OR (p_provider_cost_usd IS NOT NULL AND (p_provider_cost_usd < 0 OR p_provider_cost_usd > 100000)) THEN
    RAISE EXCEPTION 'JOB_SETTLEMENT_INVALID: invalid settlement decision' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_job FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.user_id IS DISTINCT FROM p_user_id
    OR v_job.status IS DISTINCT FROM p_expected_status
    OR v_job.usage_log_id IS DISTINCT FROM p_usage_log_id THEN
    RAISE EXCEPTION 'JOB_SETTLEMENT_CONFLICT: owned terminal job and matching reservation required' USING ERRCODE = '55021';
  END IF;
  -- The same rule under the lock (a deliberate refund set since the read above wins).
  IF p_expected_status = 'failed' AND p_actual_credits <> 0
    AND NOT (v_job.billing_charged_block AND NOT v_job.billing_force_refund) THEN
    RAISE EXCEPTION 'JOB_SETTLEMENT_INVALID: invalid settlement decision' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_usage FROM public.usage_logs WHERE id = p_usage_log_id FOR UPDATE;
  IF NOT FOUND OR v_usage.job_id IS DISTINCT FROM p_job_id
    OR coalesce(v_usage.on_behalf_of, v_usage.user_id) IS DISTINCT FROM p_user_id
    OR v_usage.workspace_id IS DISTINCT FROM v_job.workspace_id
    OR v_usage.metadata->>'reservation_mode' IS DISTINCT FROM 'job-once'
    OR p_actual_credits > v_usage.credits_used THEN
    RAISE EXCEPTION 'JOB_SETTLEMENT_CONFLICT: reservation differs or settlement exceeds its ceiling' USING ERRCODE = '55021';
  END IF;
  -- A kept block (940) settles at its READY checkpoint and nothing else: a caller
  -- that did not keep it (a failure path settling at 0) is refused, and so is any
  -- other figure. Without a ready checkpoint it is not settled here at all.
  IF p_expected_status = 'failed' AND v_job.billing_charged_block AND NOT v_job.billing_force_refund THEN
    v_kept := v_usage.metadata->'job_settlement_checkpoint';
    IF v_kept IS NULL OR coalesce((v_kept->>'ready')::boolean, false) IS NOT TRUE
      OR (v_kept->>'actualCredits')::integer IS DISTINCT FROM p_actual_credits THEN
      RAISE EXCEPTION 'JOB_SETTLEMENT_CONFLICT: a blocked result keeps its ready charge' USING ERRCODE = '55021';
    END IF;
  END IF;
  v_decision := jsonb_build_object('version',1,'status',p_expected_status,'actualCredits',p_actual_credits,
    'receiptHash',p_receipt_hash,'providerCostUsd',p_provider_cost_usd);
  IF v_usage.metadata ? 'job_settlement' THEN
    IF v_usage.metadata->'job_settlement' IS DISTINCT FROM v_decision
      OR v_usage.credits_charged IS DISTINCT FROM p_actual_credits
      OR v_usage.status IS DISTINCT FROM (CASE WHEN p_actual_credits=0 THEN 'refunded' ELSE 'committed' END) THEN
      RAISE EXCEPTION 'JOB_SETTLEMENT_CONFLICT: settlement was already decided differently' USING ERRCODE = '55021';
    END IF;
    RETURN jsonb_build_object('jobId',p_job_id,'usageLogId',p_usage_log_id,
      'actualCredits',p_actual_credits,'releasedCredits',v_usage.credits_used-p_actual_credits,
      'receiptHash',p_receipt_hash,'replayed',true);
  END IF;
  IF v_usage.status IS DISTINCT FROM 'reserved' THEN
    RAISE EXCEPTION 'JOB_SETTLEMENT_CONFLICT: reservation was settled by another operation' USING ERRCODE = '55021';
  END IF;
  IF p_actual_credits=0 THEN
    PERFORM public.refund_credits(p_usage_log_id);
  ELSE
    PERFORM public.commit_credits(p_usage_log_id,p_actual_credits);
  END IF;
  UPDATE public.usage_logs SET credits_charged=p_actual_credits,
    cost_usd=coalesce(p_provider_cost_usd,cost_usd),
    metadata=metadata || jsonb_build_object('job_settlement',v_decision)
    WHERE id=p_usage_log_id;
  UPDATE public.jobs SET credits_actual=p_actual_credits,
    provider_cost=coalesce(p_provider_cost_usd,provider_cost) WHERE id=p_job_id;
  v_diff := v_usage.credits_used-p_actual_credits;
  IF v_diff>0 THEN
    IF v_usage.workspace_id IS NOT NULL THEN
      v_type := 'org';
    ELSE
      v_type := CASE WHEN coalesce((v_usage.metadata->>'from_topup')::integer,0)>=v_diff THEN 'topup'
        WHEN coalesce((v_usage.metadata->>'from_topup')::integer,0)>0 THEN 'mixed' ELSE 'subscription' END;
      SELECT coalesce(subscription_credits,0)+coalesce(topup_credits,0) INTO v_balance
        FROM public.profiles WHERE id=v_usage.user_id;
    END IF;
    INSERT INTO public.credit_transactions(user_id,amount,credit_type,source,description,
      job_id,balance_after,workspace_id,org_id)
    VALUES(v_usage.user_id,v_diff,v_type,'refund','Unused job reservation',p_job_id,
      coalesce(v_balance,0),v_usage.workspace_id,v_usage.org_id);
  END IF;
  RETURN jsonb_build_object('jobId',p_job_id,'usageLogId',p_usage_log_id,
    'actualCredits',p_actual_credits,'releasedCredits',v_diff,'receiptHash',p_receipt_hash,'replayed',false);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_job_reservation(UUID,UUID,UUID,TEXT,INTEGER,TEXT,NUMERIC) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.settle_job_reservation(UUID,UUID,UUID,TEXT,INTEGER,TEXT,NUMERIC) TO service_role;

-- ---------------------------------------------------------------------------
-- 393, amended: a kept block is charged its ready checkpoint; without one its
-- hold stays open (deferred), never refunded on a guess.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.settle_checkpointed_job_reservation(p_usage_log_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  v_job_id UUID;
  v_job public.jobs%ROWTYPE;
  v_usage public.usage_logs%ROWTYPE;
  v_checkpoint JSONB;
  v_actual INTEGER;
  v_hash TEXT;
  v_cost NUMERIC;
  v_result JSONB;
  v_kept BOOLEAN;
BEGIN
  SELECT job_id INTO v_job_id FROM public.usage_logs WHERE id=p_usage_log_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('managed',false); END IF;
  -- Same lock order as reserve, checkpoint and final settle.
  SELECT * INTO v_job FROM public.jobs WHERE id=v_job_id FOR UPDATE;
  SELECT * INTO v_usage FROM public.usage_logs WHERE id=p_usage_log_id FOR UPDATE;
  IF v_usage.metadata->>'reservation_mode' IS DISTINCT FROM 'job-once' THEN
    RETURN jsonb_build_object('managed',false);
  END IF;
  IF v_job.id IS NULL OR v_job.usage_log_id IS DISTINCT FROM p_usage_log_id THEN
    RAISE EXCEPTION 'JOB_SETTLEMENT_CONFLICT: managed job missing or changed' USING ERRCODE='55021';
  END IF;
  IF v_job.status NOT IN ('completed','failed','cancelled') THEN
    RETURN jsonb_build_object('managed',true,'deferred',true);
  END IF;
  -- A prior exact finalizer (including the explicit settlement port) is final.
  IF v_usage.metadata ? 'job_settlement' THEN
    v_checkpoint:=v_usage.metadata->'job_settlement';
    v_result:=public.settle_job_reservation(v_job.id,v_job.user_id,p_usage_log_id,
      v_job.status,(v_checkpoint->>'actualCredits')::integer,v_checkpoint->>'receiptHash',
      (v_checkpoint->>'providerCostUsd')::numeric);
    RETURN jsonb_build_object('managed',true,'deferred',false,'settlement',v_result);
  END IF;
  v_checkpoint:=v_usage.metadata->'job_settlement_checkpoint';
  IF v_job.status='completed' AND (v_checkpoint IS NULL OR coalesce((v_checkpoint->>'ready')::boolean,false) IS NOT TRUE) THEN
    RAISE EXCEPTION 'JOB_SETTLEMENT_NOT_READY: completed job has no final decision' USING ERRCODE='55022';
  END IF;
  -- 940: a blocked result that keeps its charge, unless a deliberate refund overrides it.
  v_kept:=v_job.status='failed' AND v_job.billing_charged_block AND NOT v_job.billing_force_refund;
  IF v_kept AND (v_checkpoint IS NULL OR coalesce((v_checkpoint->>'ready')::boolean,false) IS NOT TRUE) THEN
    RETURN jsonb_build_object('managed',true,'deferred',true);
  END IF;
  v_actual:=CASE WHEN v_job.billing_force_refund THEN 0
    WHEN v_kept THEN coalesce((v_checkpoint->>'actualCredits')::integer,0)
    WHEN v_job.status='failed' THEN 0
    ELSE coalesce((v_checkpoint->>'actualCredits')::integer,0) END;
  v_cost:=(v_checkpoint->>'providerCostUsd')::numeric;
  v_hash:=encode(sha256(convert_to(jsonb_build_object('version',1,'jobId',v_job.id,
    'status',v_job.status,'forceRefund',v_job.billing_force_refund,'actualCredits',v_actual,
    'checkpointHash',v_checkpoint->>'receiptHash')::text,'UTF8')),'hex');
  v_result:=public.settle_job_reservation(v_job.id,v_job.user_id,p_usage_log_id,v_job.status,v_actual,v_hash,v_cost);
  RETURN jsonb_build_object('managed',true,'deferred',false,'settlement',v_result);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_checkpointed_job_reservation(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.settle_checkpointed_job_reservation(UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- 722, amended: a kept block is charged from its route ledger, as a delivered job.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_video_route_credits(
  p_usage_log_id uuid, p_job_id uuid, p_actual_credits integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  l public.usage_logs%ROWTYPE;
  receipt jsonb;
BEGIN
  PERFORM id FROM public.jobs WHERE id = p_job_id AND usage_log_id = p_usage_log_id
    AND (status = 'completed' OR (status = 'failed' AND billing_charged_block AND NOT billing_force_refund)) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Routed credits require a delivered job and its reservation'; END IF;
  -- A reversal locks the usage row first. Retry the rolled-back transaction on contention.
  SELECT * INTO STRICT l FROM public.usage_logs WHERE id = p_usage_log_id AND job_id = p_job_id FOR UPDATE NOWAIT;
  IF l.status = 'committed' AND l.metadata->'videoRouteReceipt' IS NOT NULL THEN
    RETURN l.metadata->'videoRouteReceipt';
  END IF;
  IF l.status <> 'reserved' THEN RAISE EXCEPTION 'Missing routed settlement receipt'; END IF;
  receipt := public.commit_credits_metered(p_usage_log_id, p_actual_credits);
  IF receipt->>'charged' IS NULL OR receipt->>'shortfall' IS NULL OR receipt->>'collected_over_hold' IS NULL THEN
    RAISE EXCEPTION 'Missing metered settlement receipt';
  END IF;
  UPDATE public.usage_logs SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('videoRouteReceipt', receipt)
    WHERE id = p_usage_log_id AND status = 'committed' AND credits_charged = (receipt->>'charged')::integer;
  IF NOT FOUND THEN RAISE EXCEPTION 'Metered receipt does not match the committed charge'; END IF;
  IF (receipt->>'shortfall')::integer > 0 THEN
    INSERT INTO public.video_route_debts(usage_log_id,job_id,env,user_id,requester_id,workspace_id,org_id,payer,
      original_shortfall,requested,verified_charged,remaining,pool_remaining,allowance_enforced,member_spend)
    VALUES(l.id,p_job_id,
      -- The environment that ran the job, always the same one: its settlement's row, else its
      -- first ledger row, else the decision stored on the job, else the server asking.
      coalesce((SELECT env FROM public.video_route_ledger WHERE job_id=p_job_id AND kind='settle' ORDER BY id LIMIT 1),
        (SELECT env FROM public.video_route_ledger WHERE job_id=p_job_id ORDER BY id LIMIT 1),
        (SELECT input_data->'__videoRoute'->>'env' FROM public.jobs WHERE id=p_job_id),
        public.video_route_request_env(),'unknown'),l.user_id,
      coalesce(l.on_behalf_of,l.user_id),l.workspace_id,l.org_id,receipt->>'payer',(receipt->>'shortfall')::integer,
      p_actual_credits,p_actual_credits-(receipt->>'shortfall')::integer,(receipt->>'shortfall')::integer,
      CASE WHEN l.workspace_id IS NULL THEN (receipt->>'shortfall')::integer ELSE 0 END,
      coalesce((l.metadata->'payer'->>'allowance_enforced')::boolean,false),coalesce((l.metadata->'payer'->>'member_spend')::boolean,false));
    IF receipt->>'payer'='external_wallet' THEN
      PERFORM public.recover_video_pool_credits(l.user_id,(receipt->>'shortfall')::integer,'external-reserve',l.id::text,coalesce(l.on_behalf_of,l.user_id),true);
    END IF;
  END IF;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.commit_video_route_credits(uuid,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_video_route_credits(uuid,uuid,integer) TO service_role;

-- ---------------------------------------------------------------------------
-- 722, amended: a kept block records its delivered add-ons as a completion does
-- (the failure that blocks it writes the mark and the add-ons in one update,
-- so NEW carries both). Everything else is 722's function as it was.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.queue_completed_video_settlement() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'completed' AND NEW.metadata ? 'videoRouteRun' AND NOT ((NEW.metadata->'videoRouteRun') ? 'opts') THEN
    RAISE EXCEPTION 'Routed run delivery was not prepared';
  END IF;
  IF (NEW.status = 'completed' OR (NEW.status = 'failed' AND NEW.billing_charged_block AND NOT NEW.billing_force_refund))
    AND NEW.video_route_addons_base IS NOT NULL THEN
    INSERT INTO public.video_route_ledger(job_id,env,kind,addons_base)
      SELECT NEW.id, env, 'addons', NEW.video_route_addons_base FROM public.video_route_ledger WHERE job_id=NEW.id AND kind='start' LIMIT 1
      ON CONFLICT (job_id,kind,send,key) DO UPDATE SET addons_base=excluded.addons_base;
  END IF;
  IF NEW.parent_job_id IS NOT NULL AND NEW.input_data->'__deferSettlement' = 'true'::jsonb THEN RETURN NEW; END IF;
  INSERT INTO public.video_route_ledger (job_id, env, kind, state)
    SELECT NEW.id, env, 'settle', 'retry' FROM public.video_route_ledger
    WHERE job_id = NEW.id AND kind = 'start' LIMIT 1
    ON CONFLICT (job_id,kind,send,key) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_completed_video_settlement() FROM PUBLIC, anon, authenticated;
