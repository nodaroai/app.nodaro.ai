-- ============================================================================
-- Behavioral proof: migration 900 — a run that came back unchanged is given
-- back whole (release_unchanged_run).
--
-- Runs AFTER the whole migration chain, in a transaction that rolls back. Its
-- own uuid range (...-0000009001xx).
--
--   1  refused while the run still runs, for a run completed without its
--      unchanged mark, and for a step (not a run): nothing moves.
--   2  a personal payer: the run's own open fee is refunded, every settled
--      step (a partial commit, a grandchild, a settled side hold) is reversed,
--      a held step is refunded; the balance ends exactly where it started;
--      each reversed step has its refund line; every job reads charged 0.
--   3  a repeat moves nothing and answers the same nothing-left figures.
--   4  a step still running: the pass refunds its hold and says it is live;
--      its later commit charges nothing; the next pass finishes (live 0).
--   5  a workspace payer: the budget's spend goes back to where it started.
--   6  a deployment payer with an enforced allowance: the payer's credits and
--      the requester's allowance spend both go back.
--   7  grants: the function and the table are the service role's only.
--   8  a covered First Remake run: the account's own credits come back, the
--      cover's share goes nowhere, the offer is released (the account keeps its
--      first remake) and the cover's ledger line is offset.
--   9  a managed (job-once) hold is settled at 0 through its own settlement.
--   10 an external-wallet charge is left as it is and counted unsupported.
--   11 a job made after the run completed (it names the run) is never touched.
-- ============================================================================
BEGIN;

CREATE FUNCTION pg_temp.assert_eq(label text, got text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'ASSERT FAIL %: got %, want %', label, got, want; END IF;
  RAISE NOTICE 'ok %', label;
END $$;

INSERT INTO auth.users(id,email) VALUES
  ('00000000-0000-4000-8000-000000900101','run-release-1@example.test');
UPDATE public.profiles SET tier='business',subscription_tier='business',subscription_credits=1000,topup_credits=200,
  daily_spent_credits=0,lifetime_topup_credits=1
 WHERE id='00000000-0000-4000-8000-000000900101';

CREATE FUNCTION pg_temp.balance() RETURNS integer LANGUAGE sql AS $$
  SELECT subscription_credits + topup_credits FROM public.profiles WHERE id='00000000-0000-4000-8000-000000900101'
$$;
CREATE FUNCTION pg_temp.hold(p_job uuid, p_credits integer, p_model text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  v := public.reserve_credits('00000000-0000-4000-8000-000000900101', p_credits, p_job, p_model);
  UPDATE public.jobs SET usage_log_id = v, credits = p_credits WHERE id = p_job;
  RETURN v;
END $$;

CREATE TEMP TABLE start_balance AS SELECT pg_temp.balance() AS v;

-- The run (processing) and its steps.
INSERT INTO public.jobs(id,user_id,status) VALUES
  ('00000000-0000-4000-8000-000000900111','00000000-0000-4000-8000-000000900101','processing');
INSERT INTO public.jobs(id,user_id,status,parent_job_id) VALUES
  ('00000000-0000-4000-8000-000000900112','00000000-0000-4000-8000-000000900101','processing','00000000-0000-4000-8000-000000900111'),
  ('00000000-0000-4000-8000-000000900113','00000000-0000-4000-8000-000000900101','processing','00000000-0000-4000-8000-000000900111'),
  ('00000000-0000-4000-8000-000000900114','00000000-0000-4000-8000-000000900101','processing','00000000-0000-4000-8000-000000900111'),
  ('00000000-0000-4000-8000-000000900115','00000000-0000-4000-8000-000000900101','processing','00000000-0000-4000-8000-000000900112');

CREATE TEMP TABLE logs(k text PRIMARY KEY, id uuid);
INSERT INTO logs VALUES
  ('fee',     pg_temp.hold('00000000-0000-4000-8000-000000900111', 40, 'cast-swap')),
  ('picture', pg_temp.hold('00000000-0000-4000-8000-000000900112', 56, 'gpt-image')),
  ('label',   pg_temp.hold('00000000-0000-4000-8000-000000900113', 10, 'llm-chat')),
  ('render',  pg_temp.hold('00000000-0000-4000-8000-000000900114', 300, 'seedance-2')),
  ('mask',    pg_temp.hold('00000000-0000-4000-8000-000000900115', 20, 'mask'));
-- A side hold the run made for one reading.
INSERT INTO logs SELECT 'side', (public.reserve_llm_side_hold('00000000-0000-4000-8000-000000900101', 5,
  '00000000-0000-4000-8000-000000900111', 'image-to-text:claude', 'read-1')->>'usageLogId')::uuid;

-- The steps settle as they would: the picture whole, the label below its hold,
-- the mask whole, the side hold whole; the render stays held (deferred).
SELECT public.commit_credits((SELECT id FROM logs WHERE k='picture'), 56);
SELECT public.commit_credits((SELECT id FROM logs WHERE k='label'), 7);
SELECT public.commit_credits((SELECT id FROM logs WHERE k='mask'), 20);
SELECT public.commit_credits((SELECT id FROM logs WHERE k='side'), 5);
UPDATE public.jobs SET status='completed', credits_actual = 56 WHERE id IN ('00000000-0000-4000-8000-000000900112','00000000-0000-4000-8000-000000900113','00000000-0000-4000-8000-000000900114','00000000-0000-4000-8000-000000900115');

SELECT pg_temp.assert_eq('0 the run has been charged so far',
  ((SELECT v FROM start_balance) - pg_temp.balance())::text, (40 + 56 + 7 + 300 + 20 + 5)::text);

-- 1. Refusals.
SELECT pg_temp.assert_eq('1a refused while the run runs',
  public.release_unchanged_run('00000000-0000-4000-8000-000000900111')->>'why', 'not_completed');
UPDATE public.jobs SET status='completed', output_data='{"videoUrl":"x"}' WHERE id='00000000-0000-4000-8000-000000900111';
SELECT pg_temp.assert_eq('1b refused for a run without its unchanged mark',
  public.release_unchanged_run('00000000-0000-4000-8000-000000900111')->>'why', 'not_unchanged');
UPDATE public.jobs SET output_data='{"videoUrl":"x","unchanged":false}' WHERE id='00000000-0000-4000-8000-000000900111';
SELECT pg_temp.assert_eq('1b2 refused for a mark that is not one (false)',
  public.release_unchanged_run('00000000-0000-4000-8000-000000900111')->>'why', 'not_unchanged');
SELECT pg_temp.assert_eq('1c refused for a step',
  public.release_unchanged_run('00000000-0000-4000-8000-000000900112')->>'why', 'not_a_run');
SELECT pg_temp.assert_eq('1d nothing moved on a refusal',
  ((SELECT v FROM start_balance) - pg_temp.balance())::text, (40 + 56 + 7 + 300 + 20 + 5)::text);
SELECT pg_temp.assert_eq('1e an unknown job',
  public.release_unchanged_run('00000000-0000-4000-8000-000000900199')->>'outcome', 'not_found');

-- 2. The release.
UPDATE public.jobs SET output_data='{"videoUrl":"x","unchanged":{"message":"We couldn''t put you in this video."}}'
 WHERE id='00000000-0000-4000-8000-000000900111';
CREATE TEMP TABLE r2 AS SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900111') AS a;
SELECT pg_temp.assert_eq('2a released', (SELECT a->>'outcome' FROM r2), 'released');
SELECT pg_temp.assert_eq('2b four settled charges reversed (picture, label, mask, side)', (SELECT a->>'reversed' FROM r2), '4');
SELECT pg_temp.assert_eq('2c two open holds refunded (the fee, the held render)', (SELECT a->>'refunded' FROM r2), '2');
SELECT pg_temp.assert_eq('2d the credits given back', (SELECT a->>'credits' FROM r2), (40 + 56 + 7 + 300 + 20 + 5)::text);
SELECT pg_temp.assert_eq('2e finished: nothing live, nothing open', (SELECT (a->>'live') || '/' || (a->>'open') FROM r2), '0/0');
SELECT pg_temp.assert_eq('2f the balance is exactly where it started', pg_temp.balance()::text, (SELECT v FROM start_balance)::text);
SELECT pg_temp.assert_eq('2g every log of the run is refunded',
  (SELECT count(*)::text FROM public.usage_logs WHERE id IN (SELECT id FROM logs) AND status = 'refunded'), '6');
SELECT pg_temp.assert_eq('2h every log carries the run_release mark',
  (SELECT count(*)::text FROM public.usage_logs WHERE id IN (SELECT id FROM logs) AND metadata ? 'run_release'), '6');
SELECT pg_temp.assert_eq('2i a refund line for each reversed step, naming it',
  (SELECT count(*)::text FROM public.credit_transactions WHERE source = 'refund' AND user_id='00000000-0000-4000-8000-000000900101'
     AND job_id IN ('00000000-0000-4000-8000-000000900112','00000000-0000-4000-8000-000000900113','00000000-0000-4000-8000-000000900115','00000000-0000-4000-8000-000000900111')), '4');
SELECT pg_temp.assert_eq('2j the label''s refund line is what it was charged (7)',
  (SELECT amount::text FROM public.credit_transactions WHERE source = 'refund' AND job_id='00000000-0000-4000-8000-000000900113'), '7');
SELECT pg_temp.assert_eq('2k every job of the run reads charged 0, a deliberate refund',
  (SELECT count(*)::text FROM public.jobs WHERE id::text LIKE '00000000-0000-4000-8000-0000009001%' AND credits_actual = 0 AND billing_force_refund), '5');
SELECT pg_temp.assert_eq('2l the side hold is closed as refunded',
  (SELECT outcome FROM public.llm_side_holds WHERE usage_log_id = (SELECT id FROM logs WHERE k='side')), 'refunded');

-- 3. A repeat.
CREATE TEMP TABLE r3 AS SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900111') AS a;
SELECT pg_temp.assert_eq('3a a repeat moves nothing',
  (SELECT (a->>'reversed') || '/' || (a->>'refunded') || '/' || (a->>'credits') || '/' || (a->>'open') FROM r3), '0/0/0/0');
SELECT pg_temp.assert_eq('3b the balance stays where it started', pg_temp.balance()::text, (SELECT v FROM start_balance)::text);
SELECT pg_temp.assert_eq('3c no second refund line',
  (SELECT count(*)::text FROM public.credit_transactions WHERE source = 'refund' AND user_id='00000000-0000-4000-8000-000000900101'), '4');
DO $$ BEGIN PERFORM public.commit_credits((SELECT id FROM logs WHERE k='render'), 300); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT pg_temp.assert_eq('3d a late settle of a released step charges nothing', pg_temp.balance()::text, (SELECT v FROM start_balance)::text);

-- 4. A step still running when the run is released.
INSERT INTO public.jobs(id,user_id,status) VALUES
  ('00000000-0000-4000-8000-000000900121','00000000-0000-4000-8000-000000900101','processing');
INSERT INTO public.jobs(id,user_id,status,parent_job_id) VALUES
  ('00000000-0000-4000-8000-000000900122','00000000-0000-4000-8000-000000900101','processing','00000000-0000-4000-8000-000000900121');
INSERT INTO logs VALUES
  ('fee4',  pg_temp.hold('00000000-0000-4000-8000-000000900121', 40, 'cast-swap')),
  ('step4', pg_temp.hold('00000000-0000-4000-8000-000000900122', 30, 'depth'));
UPDATE public.jobs SET status='completed', output_data='{"unchanged":true}' WHERE id='00000000-0000-4000-8000-000000900121';
CREATE TEMP TABLE r4 AS SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900121') AS a;
SELECT pg_temp.assert_eq('4a the running step is live, its hold refunded',
  (SELECT (a->>'refunded') || '/' || (a->>'live') || '/' || (a->>'open') FROM r4), '2/1/0');
DO $$ BEGIN PERFORM public.commit_credits((SELECT id FROM logs WHERE k='step4'), 30); EXCEPTION WHEN OTHERS THEN NULL; END $$;
UPDATE public.jobs SET status='completed' WHERE id='00000000-0000-4000-8000-000000900122';
SELECT pg_temp.assert_eq('4b its later commit charged nothing', pg_temp.balance()::text, (SELECT v FROM start_balance)::text);
SELECT pg_temp.assert_eq('4c the next pass finishes',
  (SELECT (a->>'live') || '/' || (a->>'open') FROM (SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900121') AS a) x), '0/0');

-- 5. A workspace payer.
INSERT INTO auth.users(id,email) VALUES
  ('00000000-0000-4000-8000-000000900103','run-release-ws-owner@example.test'),
  ('00000000-0000-4000-8000-000000900104','run-release-ws-member@example.test');
INSERT INTO public.organizations (id, slug, name, kind, owner_user_id, status, settings) VALUES
  ('a0000000-0000-4000-8000-000000900101', 'run-release-org', 'Run Release Org', 'school',
   '00000000-0000-4000-8000-000000900103', 'active', '{}');
INSERT INTO public.workspaces (id, org_id, name, slug) VALUES
  ('b0000000-0000-4000-8000-000000900101', 'a0000000-0000-4000-8000-000000900101', 'Run Release WS', 'run-release-ws');
INSERT INTO public.organization_members (org_id, user_id, role, status) VALUES
  ('a0000000-0000-4000-8000-000000900101', '00000000-0000-4000-8000-000000900103', 'owner', 'active'),
  ('a0000000-0000-4000-8000-000000900101', '00000000-0000-4000-8000-000000900104', 'member', 'active');
INSERT INTO public.workspace_members (workspace_id, org_id, user_id, role, status) VALUES
  ('b0000000-0000-4000-8000-000000900101', 'a0000000-0000-4000-8000-000000900101', '00000000-0000-4000-8000-000000900104', 'member', 'active');
SELECT public.grant_org_credits_idempotent('a0000000-0000-4000-8000-000000900101', 500, 'cs_run_release_org', 'org_purchase', 2.50);
SELECT public.allocate_workspace_credits('a0000000-0000-4000-8000-000000900101',
  'b0000000-0000-4000-8000-000000900101', 300, '00000000-0000-4000-8000-000000900103');
CREATE TEMP TABLE ws_start AS SELECT spent_credits, reserved_credits FROM public.workspace_budgets WHERE workspace_id='b0000000-0000-4000-8000-000000900101';
INSERT INTO public.jobs(id,user_id,status,workspace_id) VALUES
  ('00000000-0000-4000-8000-000000900131','00000000-0000-4000-8000-000000900104','processing','b0000000-0000-4000-8000-000000900101');
INSERT INTO public.jobs(id,user_id,status,workspace_id,parent_job_id) VALUES
  ('00000000-0000-4000-8000-000000900132','00000000-0000-4000-8000-000000900104','processing','b0000000-0000-4000-8000-000000900101','00000000-0000-4000-8000-000000900131');
INSERT INTO logs VALUES
  ('wsfee',  public.reserve_credits('00000000-0000-4000-8000-000000900104', 40, '00000000-0000-4000-8000-000000900131', 'cast-swap', NULL, NULL, false, NULL, false, 'b0000000-0000-4000-8000-000000900101')),
  ('wsstep', public.reserve_credits('00000000-0000-4000-8000-000000900104', 56, '00000000-0000-4000-8000-000000900132', 'gpt-image', NULL, NULL, false, NULL, false, 'b0000000-0000-4000-8000-000000900101'));
SELECT public.commit_credits((SELECT id FROM logs WHERE k='wsstep'), 56);
SELECT public.commit_credits((SELECT id FROM logs WHERE k='wsfee'), 40);
UPDATE public.jobs SET status='completed' WHERE id='00000000-0000-4000-8000-000000900132';
UPDATE public.jobs SET status='completed', output_data='{"unchanged":{"message":"m"}}' WHERE id='00000000-0000-4000-8000-000000900131';
SELECT pg_temp.assert_eq('5a the workspace was charged', (SELECT (spent_credits - (SELECT spent_credits FROM ws_start))::text FROM public.workspace_budgets WHERE workspace_id='b0000000-0000-4000-8000-000000900101'), '96');
SELECT pg_temp.assert_eq('5b released',
  (SELECT a->>'reversed' FROM (SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900131') AS a) x), '2');
SELECT pg_temp.assert_eq('5c the workspace''s spend and holds are where they started',
  (SELECT spent_credits || '/' || reserved_credits FROM public.workspace_budgets WHERE workspace_id='b0000000-0000-4000-8000-000000900101'),
  (SELECT spent_credits || '/' || reserved_credits FROM ws_start));

-- 6. A deployment payer with an enforced allowance.
INSERT INTO auth.users(id,email) VALUES
  ('00000000-0000-4000-8000-000000900105','run-release-payer@example.test'),
  ('00000000-0000-4000-8000-000000900106','run-release-requester@example.test');
UPDATE public.profiles SET subscription_credits=100000, topup_credits=0, daily_spent_credits=0 WHERE id='00000000-0000-4000-8000-000000900105';
DELETE FROM public.deployment_payer_settings;
INSERT INTO public.deployment_payer_settings (id, payer_user_id, default_allowance_credits)
VALUES (true, '00000000-0000-4000-8000-000000900105', 1000);
CREATE TEMP TABLE dp_start AS SELECT subscription_credits AS v FROM public.profiles WHERE id='00000000-0000-4000-8000-000000900105';
INSERT INTO public.jobs(id,user_id,status) VALUES
  ('00000000-0000-4000-8000-000000900141','00000000-0000-4000-8000-000000900106','processing');
INSERT INTO public.jobs(id,user_id,status,parent_job_id) VALUES
  ('00000000-0000-4000-8000-000000900142','00000000-0000-4000-8000-000000900106','processing','00000000-0000-4000-8000-000000900141');
INSERT INTO logs VALUES
  ('dpfee',  public.reserve_credits(p_user_id := '00000000-0000-4000-8000-000000900105', p_credits := 40, p_job_id := '00000000-0000-4000-8000-000000900141',
     p_model_identifier := 'cast-swap', p_on_behalf_of := '00000000-0000-4000-8000-000000900106', p_enforce_allowance := true)),
  ('dpstep', public.reserve_credits(p_user_id := '00000000-0000-4000-8000-000000900105', p_credits := 56, p_job_id := '00000000-0000-4000-8000-000000900142',
     p_model_identifier := 'gpt-image', p_on_behalf_of := '00000000-0000-4000-8000-000000900106', p_enforce_allowance := true));
SELECT public.commit_credits((SELECT id FROM logs WHERE k='dpstep'), 56);
UPDATE public.jobs SET status='completed' WHERE id='00000000-0000-4000-8000-000000900142';
UPDATE public.jobs SET status='completed', output_data='{"unchanged":{"message":"m"}}' WHERE id='00000000-0000-4000-8000-000000900141';
SELECT pg_temp.assert_eq('6a released (the step reversed, the fee refunded)',
  (SELECT (a->>'reversed') || '/' || (a->>'refunded') FROM (SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900141') AS a) x), '1/1');
SELECT pg_temp.assert_eq('6b the payer''s credits are where they started',
  (SELECT subscription_credits::text FROM public.profiles WHERE id='00000000-0000-4000-8000-000000900105'), (SELECT v::text FROM dp_start));
SELECT pg_temp.assert_eq('6c the requester''s allowance is where it started',
  (SELECT spent_credits || '/' || reserved_credits FROM public.deployment_user_allowances WHERE user_id='00000000-0000-4000-8000-000000900106'), '0/0');

-- 8. A covered First Remake run.
INSERT INTO auth.users(id,email) VALUES ('00000000-0000-4000-8000-000000900107','run-release-fr@example.test');
UPDATE public.profiles SET subscription_credits = 300, topup_credits = 0, lifetime_topup_credits = 0,
  tier = 'free', subscription_tier = 'free', free_grant_state = 'granted' WHERE id = '00000000-0000-4000-8000-000000900107';
INSERT INTO public.jobs(id,user_id,status,job_type,input_data) VALUES
  ('00000000-0000-4000-8000-000000900151','00000000-0000-4000-8000-000000900107','pending','cast-swap','{"type":"cast-swap"}');
INSERT INTO public.jobs(id,user_id,status,job_type,input_data,parent_job_id) VALUES
  ('00000000-0000-4000-8000-000000900152','00000000-0000-4000-8000-000000900107','pending','generate-video','{"type":"generate-video"}','00000000-0000-4000-8000-000000900151');
SELECT pg_temp.assert_eq('8a the cover', public.grant_first_remake_cover('00000000-0000-4000-8000-000000900107', '00000000-0000-4000-8000-000000900151', 520)::text, '220');
INSERT INTO logs VALUES
  ('frfee',   public.reserve_credits('00000000-0000-4000-8000-000000900107', 12, '00000000-0000-4000-8000-000000900151', 'cast-swap')),
  ('frchild', public.reserve_credits('00000000-0000-4000-8000-000000900107', 508, '00000000-0000-4000-8000-000000900152', 'seedance-2-5'));
SELECT public.commit_credits((SELECT id FROM logs WHERE k='frchild'), 418);
UPDATE public.jobs SET status='completed' WHERE id='00000000-0000-4000-8000-000000900152';
UPDATE public.jobs SET status='completed', output_data='{"unchanged":{"message":"m"}}' WHERE id='00000000-0000-4000-8000-000000900151';
SELECT public.commit_credits((SELECT id FROM logs WHERE k='frfee'), 12);
SELECT pg_temp.assert_eq('8b the offer ended used, the cover in the ledger',
  (SELECT status || '/' || cover_spent FROM public.first_remake_offers WHERE job_id='00000000-0000-4000-8000-000000900151')
  || '/' || (SELECT sum(amount)::text FROM public.credit_transactions WHERE user_id='00000000-0000-4000-8000-000000900107' AND source='first_remake_cover'), 'used/130/130');
CREATE TEMP TABLE r8 AS SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900151') AS a;
SELECT pg_temp.assert_eq('8c released, the offer with it', (SELECT (a->>'offer') || '/' || (a->>'open') FROM r8), 'released/0');
SELECT pg_temp.assert_eq('8d the account''s own credits are back, and no more',
  (SELECT (subscription_credits + topup_credits)::text FROM public.profiles WHERE id='00000000-0000-4000-8000-000000900107'), '300');
SELECT pg_temp.assert_eq('8e the account keeps its first remake', public.first_remake_offer_state('00000000-0000-4000-8000-000000900107'), 'available');
SELECT pg_temp.assert_eq('8f the cover''s ledger line is offset',
  (SELECT sum(amount)::text FROM public.credit_transactions WHERE user_id='00000000-0000-4000-8000-000000900107' AND source='first_remake_cover'), '0');
SELECT pg_temp.assert_eq('8g a repeat moves nothing more',
  (SELECT (a->>'reversed') || '/' || (a->>'offer') FROM (SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900151') AS a) x)
  || '/' || (SELECT count(*)::text FROM public.credit_transactions WHERE user_id='00000000-0000-4000-8000-000000900107' AND source='first_remake_cover'), '0/released/2');

-- 9. A managed (job-once) hold.
INSERT INTO public.jobs(id,user_id,status) VALUES
  ('00000000-0000-4000-8000-000000900161','00000000-0000-4000-8000-000000900101','processing');
INSERT INTO public.jobs(id,user_id,status,parent_job_id) VALUES
  ('00000000-0000-4000-8000-000000900162','00000000-0000-4000-8000-000000900101','processing','00000000-0000-4000-8000-000000900161');
CREATE TEMP TABLE b9 AS SELECT pg_temp.balance() AS v;
INSERT INTO logs VALUES
  ('mfee',  pg_temp.hold('00000000-0000-4000-8000-000000900161', 40, 'cast-swap')),
  ('mstep', (public.reserve_job_credits('00000000-0000-4000-8000-000000900101', 25, '00000000-0000-4000-8000-000000900162', 'veo3')->>'usageLogId')::uuid);
UPDATE public.jobs SET status='completed' WHERE id='00000000-0000-4000-8000-000000900162';
UPDATE public.jobs SET status='completed', output_data='{"unchanged":{"message":"m"}}' WHERE id='00000000-0000-4000-8000-000000900161';
CREATE TEMP TABLE r9 AS SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900161') AS a;
SELECT pg_temp.assert_eq('9a both holds given back', (SELECT (a->>'refunded') || '/' || (a->>'open') FROM r9), '2/0');
SELECT pg_temp.assert_eq('9b the managed hold settled at 0 by its own settlement',
  (SELECT status || '/' || (metadata->'job_settlement'->>'actualCredits') FROM public.usage_logs WHERE id=(SELECT id FROM logs WHERE k='mstep')), 'refunded/0');
SELECT pg_temp.assert_eq('9c the balance is back', pg_temp.balance()::text, (SELECT v FROM b9)::text);

-- 10. An external-wallet charge, and 11. a job made after the run completed.
INSERT INTO public.jobs(id,user_id,status) VALUES
  ('00000000-0000-4000-8000-000000900171','00000000-0000-4000-8000-000000900101','processing');
INSERT INTO public.jobs(id,user_id,status,parent_job_id) VALUES
  ('00000000-0000-4000-8000-000000900172','00000000-0000-4000-8000-000000900101','processing','00000000-0000-4000-8000-000000900171');
INSERT INTO logs VALUES ('xstep', pg_temp.hold('00000000-0000-4000-8000-000000900172', 15, 'gpt-image'));
UPDATE public.usage_logs SET metadata = metadata || '{"external_wallet":true}' WHERE id=(SELECT id FROM logs WHERE k='xstep');
UPDATE public.jobs SET status='completed', completed_at = now(), output_data='{"unchanged":{"message":"m"}}'
 WHERE id='00000000-0000-4000-8000-000000900171';
INSERT INTO public.jobs(id,user_id,status,parent_job_id) VALUES
  ('00000000-0000-4000-8000-000000900173','00000000-0000-4000-8000-000000900101','processing','00000000-0000-4000-8000-000000900171');
INSERT INTO logs VALUES ('later', pg_temp.hold('00000000-0000-4000-8000-000000900173', 33, 'full-quality'));
-- (One transaction: its clock stands still, so the later hold is dated after the run's end by hand.)
UPDATE public.usage_logs SET created_at = now() + interval '1 second' WHERE id=(SELECT id FROM logs WHERE k='later');
CREATE TEMP TABLE r10 AS SELECT public.release_unchanged_run('00000000-0000-4000-8000-000000900171') AS a;
SELECT pg_temp.assert_eq('10a the external-wallet charge is counted, not given back', (SELECT a->>'unsupported' FROM r10), '1');
SELECT pg_temp.assert_eq('10b it is left as it was', (SELECT status FROM public.usage_logs WHERE id=(SELECT id FROM logs WHERE k='xstep')), 'reserved');
SELECT pg_temp.assert_eq('11 a job made after the run completed is untouched', (SELECT status FROM public.usage_logs WHERE id=(SELECT id FROM logs WHERE k='later')), 'reserved');

-- 7. Grants.
SELECT pg_temp.assert_eq('7a no client role may run the release',
  (has_function_privilege('anon', 'public.release_unchanged_run(uuid)', 'EXECUTE')
   OR has_function_privilege('authenticated', 'public.release_unchanged_run(uuid)', 'EXECUTE'))::text, 'false');
SELECT pg_temp.assert_eq('7b the service role may',
  has_function_privilege('service_role', 'public.release_unchanged_run(uuid)', 'EXECUTE')::text, 'true');
SELECT pg_temp.assert_eq('7c no client role may read the requests',
  (has_table_privilege('anon', 'public.run_releases', 'SELECT') OR has_table_privilege('authenticated', 'public.run_releases', 'SELECT'))::text, 'false');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
