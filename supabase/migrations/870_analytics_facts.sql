-- ============================================================================
-- 870 — customer analytics: a row per customer per day, and a row per model per
-- day (ee/analytics/facts/).
--
-- The numbers (health, activation, value, retention) are worked out from these
-- two small tables, never from the app's own rows, for two reasons. They are
-- read many times over months of history, and a run is deleted: 30 days after it
-- is put in the trash, and at once with its workflow or when somebody asks. What
-- it cost and that it happened would go with it. A day is counted again every
-- night for its first four weeks, while a run's status and charge can still
-- change; what is deleted meanwhile is kept as it is counted (3), and a day that
-- still comes out with fewer runs than before stays as it was.
--
-- 1. customer_days: what one account did on one day (UTC): how many results it
--    got and how they ended, how often it asked for something itself, how long
--    runs waited, what they used in credits and cost the platform, the early
--    steps (a share, a saved workflow, an invitation), and its visits (migration
--    795) with how long they lasted, to the last activity in each. Visits to
--    non-production hosts (next.*) are left out, and workflows the app made by
--    itself. Counts only. Goes with the account.
-- 2. model_days: per day, lane, kind of run, model and kind of account: how
--    many, how they ended and what they cost, to compare with the providers'
--    invoices and to know what the customers' runs cost also once an account is
--    gone.
-- 3. analytics_deleted_runs: what a run was counted as (its kind, model, cost and
--    how it ended; no prompt, no file, no error), kept when the run is deleted
--    while its day is still counted; and what a message to the assistant or a
--    film's model call was counted as, which go with a workflow or a film. One that
--    went with its account is kept without it. A request that was refused (no
--    credits, no price) is no run: its row is deleted again the moment it was
--    asked for. Where days are not counted, nothing is kept.
-- 4. analytics_run_places: what a run was part of, where the run does not say it: a
--    step the engine runs over one of our own routes, kept as it is made; and kept when
--    that is deleted: a deleted workflow leaves its runs, which would look like runs of
--    their own.
--    analytics_deleted_asks: that an account asked for something, kept when the
--    workflow's run or the film it asked for is deleted.
-- How the days are counted from these is migration 871.
--
-- A "result" is a run that is not a step of another run: a workflow's runs are
-- each a result; a component's, or an episode tool's, is the one run it was asked
-- for as. An "attempt" is what was asked for at once: one run, or all the runs of
-- a workflow or a film; a streak of failures is counted in attempts. A step the engine
-- runs over one of our own routes (a text, a component) is its run's. One from before
-- that was kept (4) is a result where it says what it is, unless the inside of another
-- run names it, and never an attempt. What an account "asked for"
-- is a run, a workflow, an app or a film it started, by hand, through an assistant or
-- through the API: not what a schedule, a webhook or a bot started for it, which is a
-- result and no sign that anybody came. A message to the
-- assistant in the editor is neither: it is counted from its own table, with what it
-- cost, and not from the run that holds its credits. The model cost of an account's
-- day is what its runs cost (steps too), plus those messages and the films' model
-- calls.
--
-- The triggers on the app's own tables are in the files that follow, one table in
-- each (875 jobs, 876 copilot_turns, 877 llm_calls, 878 workflow_executions, 879
-- pipelines, 880 journey_events): a file is one transaction, and one that holds a
-- lock on a live table while it waits for another can deadlock with a request that
-- takes them in the other order. Here it is profiles alone: the foreign key and the
-- trigger both take SHARE ROW EXCLUSIVE, so nothing is upgraded; writes to it wait
-- for this file, reads do not.
--
-- Written and read by the server only (service role). RLS on, no policies.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.customer_days (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- UTC.
  day date NOT NULL,
  -- How often it asked for something itself.
  asked integer NOT NULL DEFAULT 0,
  -- Results, also what a schedule, a webhook or a bot started.
  runs integer NOT NULL DEFAULT 0,
  succeeded integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  images integer NOT NULL DEFAULT 0,
  videos integer NOT NULL DEFAULT 0,
  audio integer NOT NULL DEFAULT 0,
  -- How many of the day's last attempts failed in a row.
  failed_in_a_row integer NOT NULL DEFAULT 0,
  waited_runs integer NOT NULL DEFAULT 0,
  wait_ms bigint NOT NULL DEFAULT 0,
  credits_used integer NOT NULL DEFAULT 0,
  -- Without what an organization paid for.
  own_credits_used integer NOT NULL DEFAULT 0,
  cost_usd numeric(14, 6) NOT NULL DEFAULT 0,
  shares integer NOT NULL DEFAULT 0,
  workflows integer NOT NULL DEFAULT 0,
  from_template integer NOT NULL DEFAULT 0,
  invites integer NOT NULL DEFAULT 0,
  visits integer NOT NULL DEFAULT 0,
  visit_seconds integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

COMMENT ON TABLE public.customer_days IS
  'What one account did on one day, as counts: what the customer numbers are worked out from. Service role only. Migration 870.';

CREATE INDEX IF NOT EXISTS idx_customer_days_day ON public.customer_days (day);

CREATE TABLE IF NOT EXISTS public.model_days (
  day date NOT NULL,
  -- Which provider billed it, as far as the run says.
  lane text NOT NULL,
  -- What kind of run it was.
  kind text NOT NULL,
  model text NOT NULL,
  -- Whose runs: a customer's, the company's own, or nobody's (the account is gone, or there was none).
  account text NOT NULL DEFAULT 'none',
  runs integer NOT NULL DEFAULT 0,
  succeeded integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  cost_usd numeric(14, 6) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, lane, kind, model, account),
  CONSTRAINT model_days_account_check CHECK (account IN ('customer', 'internal', 'none'))
);

COMMENT ON TABLE public.model_days IS
  'Per day, lane, kind of run, model and kind of account: how many, how they ended and what they cost. Service role only. Migration 870.';

-- An account's deletion asks of every run of its last weeks whether its names are the app's (analytics_kept_kind, analytics_kept_model).
CREATE INDEX IF NOT EXISTS idx_model_days_kind ON public.model_days (kind);
CREATE INDEX IF NOT EXISTS idx_model_days_model ON public.model_days (model);

CREATE TABLE IF NOT EXISTS public.analytics_deleted_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Whose it was; null when it had no account or its account is gone. No foreign
  -- key: it would make deleting a run wait for its account's row, which a charge
  -- holds. The account's own deletion takes the name off (below).
  user_id uuid,
  created_at timestamptz NOT NULL,
  started_at timestamptz,
  status text NOT NULL,
  job_type text,
  is_result boolean NOT NULL,
  -- Null: a step the server made, which is no attempt; or nobody's any more.
  attempt uuid,
  asked boolean NOT NULL DEFAULT false,
  lane text NOT NULL,
  kind text NOT NULL,
  model text NOT NULL,
  lane_wait_ms bigint NOT NULL DEFAULT 0,
  cost_usd numeric NOT NULL DEFAULT 0
);

COMMENT ON TABLE public.analytics_deleted_runs IS
  'What a run or a model call that was deleted was counted as, for as long as its day is counted again. No prompt, file or error. Service role only. Migration 870.';

CREATE TABLE IF NOT EXISTS public.analytics_run_places (
  -- The run. No foreign key, as above: it goes when the run does while its day is counted again, else with its account or its age.
  run uuid PRIMARY KEY,
  -- Whose. No foreign key, as above.
  user_id uuid,
  is_result boolean NOT NULL,
  -- Null: a step the server made, which is no attempt.
  attempt uuid,
  kept_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.analytics_run_places IS
  'What a run was part of, where it does not say so itself or that is deleted. Service role only. Migration 870.';

CREATE INDEX IF NOT EXISTS idx_analytics_run_places_user ON public.analytics_run_places (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.analytics_deleted_asks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- No foreign key, as above: it goes with the account (below), or with its age.
  user_id uuid NOT NULL,
  asked_at timestamptz NOT NULL
);

COMMENT ON TABLE public.analytics_deleted_asks IS
  'That an account asked for something, when the workflow''s run or the film it asked for is deleted, for as long as its day is counted again. Service role only. Migration 870.';

CREATE INDEX IF NOT EXISTS idx_analytics_deleted_asks_at ON public.analytics_deleted_asks (asked_at);
CREATE INDEX IF NOT EXISTS idx_analytics_deleted_asks_user ON public.analytics_deleted_asks (user_id, asked_at);

ALTER TABLE public.analytics_deleted_asks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.analytics_deleted_asks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.analytics_deleted_asks TO service_role;

ALTER TABLE public.analytics_run_places ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.analytics_run_places FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.analytics_run_places TO service_role;

CREATE INDEX IF NOT EXISTS idx_analytics_deleted_runs_created ON public.analytics_deleted_runs (created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_deleted_runs_user ON public.analytics_deleted_runs (user_id, created_at) WHERE user_id IS NOT NULL;

ALTER TABLE public.analytics_deleted_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.analytics_deleted_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.analytics_deleted_runs TO service_role;

ALTER TABLE public.customer_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_days FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.model_days FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.customer_days TO service_role;
GRANT ALL ON public.model_days TO service_role;

-- ── What a run was ──────────────────────────────────────────────────────────
-- The kind of run it was asked as, the model it ran on and the provider that
-- billed it: what the model days are counted by, and what a failed run is listed
-- under (migration 874). Built-in functions only, so a query can work them out
-- in place.
CREATE OR REPLACE FUNCTION public.analytics_run_kind(p_input jsonb, p_job_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT left(coalesce(nullif(p_input ->> 'type', ''), nullif(p_job_type, ''), 'unknown'), 120);
$$;

CREATE OR REPLACE FUNCTION public.analytics_run_model(p_input jsonb, p_provider text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT left(coalesce(nullif(p_input ->> 'resolvedModel', ''), nullif(p_input ->> 'provider', ''), nullif(p_input ->> 'llmModel', ''), nullif(p_input ->> 'model', ''), nullif(p_provider, ''), 'unknown'), 120);
$$;

-- The task the provider gave says which provider it was; else the lane the run names.
CREATE OR REPLACE FUNCTION public.analytics_run_lane(p_provider_kind text, p_provider text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_provider_kind LIKE 'kie%' THEN 'kie'
    WHEN p_provider_kind LIKE 'fal%' THEN 'fal'
    WHEN p_provider_kind LIKE 'replicate%' THEN 'replicate'
    WHEN p_provider_kind LIKE 'elevenlabs%' THEN 'elevenlabs'
    WHEN p_provider_kind = 'heygen' THEN 'heygen'
    WHEN p_provider_kind = 'alternate-route' THEN 'alternate'
    WHEN p_provider_kind = 'house-model' THEN 'own'
    WHEN p_provider IN ('kie', 'fal', 'heygen', 'alternate') THEN p_provider
    WHEN p_provider LIKE 'replicate%' THEN 'replicate'
    WHEN p_provider LIKE 'elevenlabs%' THEN 'elevenlabs'
    WHEN p_provider = 'direct-anthropic' THEN 'anthropic'
    WHEN p_provider = 'direct-gemini' THEN 'google'
    WHEN p_provider_kind = 'anthropic-sync' THEN 'text-models'
    ELSE 'unknown'
  END;
$$;

-- A model call's lane (migration 536) as an invoice names it: the direct one is the model's own maker's.
CREATE OR REPLACE FUNCTION public.analytics_call_lane(p_lane text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE coalesce(p_lane, '') WHEN '' THEN 'text-models' WHEN 'direct' THEN 'anthropic' ELSE p_lane END;
$$;

-- Whether what a run is part of is the inside of another run: a component's, or an episode tool's.
CREATE OR REPLACE FUNCTION public.analytics_is_inside(p_component boolean, p_trigger text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_component IS TRUE OR p_trigger IS NOT DISTINCT FROM 'use_case';
$$;

-- Whether the server made a run by itself, or as a step of something that it does
-- not say. A step says which it was (node_id), whoever its workflow's run was asked for
-- through. An assistant's runs of a while said the server; what one of our apps passes
-- on for the person using it says the app, or what it was asked with; and one the
-- orchestrator made that says no run is of one that was deleted before that was kept
-- (below). One from before a run said where it came from is taken as asked for.
CREATE OR REPLACE FUNCTION public.analytics_by_server(p_source text, p_detail text, p_mcp_client text, p_input jsonb, p_submission jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_source IS NOT NULL AND NOT (p_source = 'internal' AND p_detail IS NOT DISTINCT FROM 'orchestrator')
    AND (coalesce(p_input ? 'node_id', false)
         OR (p_source = 'internal' AND p_mcp_client IS NULL AND p_submission IS NULL AND NOT coalesce(p_input ? 'origin', false)));
$$;

-- Whether such a run is a result where it was not kept of which run it is a step (4) and
-- no other run names it: a workflow's step, which says which it was; a component or an
-- episode tool in a workflow, whose inside is none; or what a worker makes at its time,
-- which says the worker. What says none of these is a step of something that does not say
-- so either (a speech the video director asks for, a panel of a reference sheet): what it
-- cost counts, and it does not.
CREATE OR REPLACE FUNCTION public.analytics_is_server_result(p_input jsonb, p_provider text, p_detail text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce(p_input ? 'node_id', false) OR coalesce(p_provider IN ('component', 'use-case'), false) OR p_detail IS NOT NULL;
$$;

-- Whether a run only starts others: a podcast pack, which ends well once one of its
-- tools starts. It is what was asked for; the tools are the results.
CREATE OR REPLACE FUNCTION public.analytics_is_pack(p_provider text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_provider IS NOT DISTINCT FROM 'podcast-pack';
$$;

-- Whether a run is there to be counted: a request that is refused has a row for a moment, which was never picked up.
CREATE OR REPLACE FUNCTION public.analytics_has_happened(p_status text, p_started timestamptz, p_created timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT p_status = 'completed' OR (p_started IS NOT NULL AND p_status NOT IN ('pending', 'queued', 'processing')) OR p_created < now() - interval '5 minutes';
$$;

-- What a row says it cost, as it is added up: never less than nothing, never "NaN", and no more than a row can have cost.
CREATE OR REPLACE FUNCTION public.analytics_cost(p_usd numeric)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN p_usd = 'NaN'::numeric OR p_usd IS NULL OR p_usd < 0 THEN 0 ELSE least(p_usd, 10000) END;
$$;

-- The runs a workflow's run names among its steps (services/workflow-engine), each once.
CREATE OR REPLACE FUNCTION public.analytics_named_runs(p_states jsonb)
RETURNS SETOF uuid
LANGUAGE sql
IMMUTABLE
-- A workflow has some steps, not the thousand a set is taken for.
ROWS 10
SET search_path = ''
AS $$
  SELECT DISTINCT named.run
  FROM (
    SELECT CASE WHEN said.id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN said.id::uuid END AS run
    FROM jsonb_each(CASE WHEN jsonb_typeof(p_states) = 'object' THEN p_states ELSE '{}'::jsonb END) s
    CROSS JOIN LATERAL (
      SELECT s.value ->> 'jobId' AS id
      UNION ALL
      SELECT i.id FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.value -> 'jobIds') = 'array' THEN s.value -> 'jobIds' ELSE '[]'::jsonb END) AS i(id)
    ) said
  ) named
  WHERE named.run IS NOT NULL;
$$;

-- A name that may stay once the account it was said by is gone: one the days name.
CREATE OR REPLACE FUNCTION public.analytics_kept_kind(p_kind text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_kind = 'unknown' OR EXISTS (SELECT 1 FROM public.model_days m WHERE m.kind = p_kind) THEN p_kind ELSE 'other' END;
$$;

CREATE OR REPLACE FUNCTION public.analytics_kept_model(p_model text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_model = 'unknown' OR EXISTS (SELECT 1 FROM public.model_days m WHERE m.model = p_model) THEN p_model ELSE 'other' END;
$$;

COMMENT ON FUNCTION public.analytics_by_server(text, text, text, jsonb, jsonb) IS 'Whether the server made a run by itself. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_is_server_result(jsonb, text, text) IS 'Whether a run the server made by itself is a result where no other run names it. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_has_happened(text, timestamptz, timestamptz) IS 'Whether a run is there to be counted. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_named_runs(jsonb) IS 'The runs a workflow''s run names among its steps. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_kept_kind(text) IS 'A kind of run that may stay without its account. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_kept_model(text) IS 'A model that may stay without its account. Service role only. Migration 870.';

REVOKE ALL ON FUNCTION public.analytics_by_server(text, text, text, jsonb, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_by_server(text, text, text, jsonb, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_by_server(text, text, text, jsonb, jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_by_server(text, text, text, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_is_server_result(jsonb, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_is_server_result(jsonb, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_is_server_result(jsonb, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_is_server_result(jsonb, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_is_pack(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_is_pack(text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_is_pack(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_is_pack(text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_cost(numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_cost(numeric) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_cost(numeric) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_cost(numeric) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_has_happened(text, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_has_happened(text, timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_has_happened(text, timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_has_happened(text, timestamptz, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_named_runs(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_named_runs(jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_named_runs(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_named_runs(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_kept_kind(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_kept_kind(text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_kept_kind(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_kept_kind(text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_kept_model(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_kept_model(text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_kept_model(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_kept_model(text) TO service_role;

COMMENT ON FUNCTION public.analytics_is_pack(text) IS 'Whether a run only starts others. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_cost(numeric) IS 'What a row says it cost, as it is added up. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_is_inside(boolean, text) IS 'Whether what a run is part of is the inside of another run. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_run_kind(jsonb, text) IS 'The kind of run a run was asked as. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_run_model(jsonb, text) IS 'The model a run ran on. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_run_lane(text, text) IS 'The provider a run was billed by, as far as it says. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_call_lane(text) IS 'The provider a model call was billed by. Service role only. Migration 870.';

REVOKE ALL ON FUNCTION public.analytics_is_inside(boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_is_inside(boolean, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_is_inside(boolean, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_is_inside(boolean, text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_run_kind(jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_run_kind(jsonb, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_run_kind(jsonb, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_run_kind(jsonb, text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_run_model(jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_run_model(jsonb, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_run_model(jsonb, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_run_model(jsonb, text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_run_lane(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_run_lane(text, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_run_lane(text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_run_lane(text, text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_call_lane(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_call_lane(text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_call_lane(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_call_lane(text) TO service_role;

-- ── A run that is deleted ───────────────────────────────────────────────────
-- Keeps what it is counted as while its day is counted again (28 days and some):
-- never its prompt, its files or its error. A run that goes with its account is
-- kept without it, and only by its day.
CREATE OR REPLACE FUNCTION public.analytics_keep_deleted_run()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- Looked at and not locked.
  v_known boolean := OLD.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.user_id);
  -- As it is counted while it is there (analytics_counted_runs).
  v_alone boolean := OLD.parent_job_id IS NULL AND OLD.workflow_execution_id IS NULL AND OLD.pipeline_id IS NULL;
  v_by_server boolean := public.analytics_by_server(OLD.source, OLD.source_detail, OLD.mcp_client, OLD.input_data, OLD.submission_context);
  v_asked boolean := v_alone AND NOT v_by_server;
  v_is_result boolean;
  v_attempt uuid;
  v_kind text := public.analytics_run_kind(OLD.input_data, OLD.job_type);
  v_model text := public.analytics_run_model(OLD.input_data, OLD.provider);
BEGIN
  -- Where days are not counted (another edition), nothing would ever need it.
  IF NOT EXISTS (SELECT 1 FROM public.analytics_sync_state a WHERE a.name = 'days:counted') THEN
    RETURN NULL;
  END IF;
  -- What it was part of, if it does not say so itself.
  DELETE FROM public.analytics_run_places p WHERE p.run = OLD.id RETURNING p.is_result, p.attempt INTO v_is_result, v_attempt;
  IF FOUND THEN
    v_asked := false;
  ELSE
    v_attempt := coalesce(OLD.workflow_execution_id, OLD.pipeline_id, CASE WHEN NOT v_by_server THEN OLD.id END);
    v_is_result := CASE
      WHEN OLD.parent_job_id IS NOT NULL OR public.analytics_is_pack(OLD.provider) THEN false
      WHEN v_alone AND v_by_server THEN public.analytics_is_server_result(OLD.input_data, OLD.provider, OLD.source_detail)
      ELSE NOT EXISTS (
        SELECT 1 FROM public.workflow_executions e
        WHERE e.id = OLD.workflow_execution_id AND public.analytics_is_inside(e.is_component_execution, e.trigger_type)
      )
    END;
  END IF;
  -- One that is refused is gone within moments, and was never counted.
  IF NOT public.analytics_has_happened(OLD.status, OLD.started_at, OLD.created_at) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.analytics_deleted_runs (user_id, created_at, started_at, status, job_type, is_result, attempt, asked, lane, kind, model, lane_wait_ms, cost_usd)
  VALUES (
    CASE WHEN v_known THEN OLD.user_id END,
    CASE WHEN v_known THEN OLD.created_at ELSE date_trunc('day', OLD.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' END,
    CASE WHEN v_known THEN OLD.started_at END,
    coalesce(OLD.status, 'unknown'), OLD.job_type, v_is_result,
    CASE WHEN v_known THEN v_attempt END,
    v_asked,
    public.analytics_run_lane(OLD.provider_kind, OLD.provider),
    CASE WHEN v_known THEN v_kind ELSE public.analytics_kept_kind(v_kind) END,
    CASE WHEN v_known THEN v_model ELSE public.analytics_kept_model(v_model) END,
    coalesce(OLD.lane_wait_ms, 0), public.analytics_cost(OLD.provider_cost)
  );
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.analytics_keep_deleted_run() IS
  'Keeps what a deleted run was counted as while its day is counted again. Trigger only. Migration 870.';

REVOKE ALL ON FUNCTION public.analytics_keep_deleted_run() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_run() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_run() FROM authenticated;

-- A message to the assistant goes with the workflow it was written in, and a
-- film's model call with its account.
CREATE OR REPLACE FUNCTION public.analytics_keep_deleted_call(p_user uuid, p_at timestamptz, p_worked boolean, p_lane text, p_kind text, p_model text, p_cost numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_known boolean := p_user IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.analytics_sync_state a WHERE a.name = 'days:counted') THEN
    RETURN;
  END IF;
  INSERT INTO public.analytics_deleted_runs (user_id, created_at, status, is_result, attempt, lane, kind, model, cost_usd)
  VALUES (
    CASE WHEN v_known THEN p_user END,
    CASE WHEN v_known THEN p_at ELSE date_trunc('day', p_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' END,
    CASE WHEN p_worked THEN 'completed' ELSE 'failed' END, false, NULL,
    public.analytics_call_lane(p_lane), p_kind, CASE WHEN v_known THEN left(p_model, 120) ELSE public.analytics_kept_model(left(p_model, 120)) END, public.analytics_cost(p_cost)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.analytics_keep_deleted_turn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.analytics_keep_deleted_call(OLD.user_id, OLD.started_at, OLD.status <> 'failed', OLD.lane, 'copilot-turn', OLD.model_id, OLD.cost_usd);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.analytics_keep_deleted_model_call()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.analytics_keep_deleted_call(OLD.user_id, OLD.created_at, OLD.success IS TRUE, OLD.lane, 'pipeline-call', OLD.model_id, OLD.cost_usd);
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.analytics_keep_deleted_call(uuid, timestamptz, boolean, text, text, text, numeric) IS
  'Keeps what a deleted model call was counted as while its day is counted again. Triggers only. Migration 870.';
COMMENT ON FUNCTION public.analytics_keep_deleted_turn() IS
  'Keeps what a deleted message to the assistant was counted as. Trigger only. Migration 870.';
COMMENT ON FUNCTION public.analytics_keep_deleted_model_call() IS
  'Keeps what a deleted model call of a film was counted as. Trigger only. Migration 870.';

REVOKE ALL ON FUNCTION public.analytics_keep_deleted_call(uuid, timestamptz, boolean, text, text, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_call(uuid, timestamptz, boolean, text, text, text, numeric) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_call(uuid, timestamptz, boolean, text, text, text, numeric) FROM authenticated;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_turn() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_turn() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_turn() FROM authenticated;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_model_call() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_model_call() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_keep_deleted_model_call() FROM authenticated;

-- ── A workflow's run, or a film, that is deleted ────────────────────────────
-- Its runs stay and no longer say what they were part of: that is kept before it
-- goes, while their days are counted again. So is that somebody asked for it: it is
-- not said anywhere else.
CREATE OR REPLACE FUNCTION public.analytics_keep_ask(p_user uuid, p_at timestamptz)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.analytics_deleted_asks (user_id, asked_at)
  SELECT p.id, p_at FROM public.profiles p WHERE p.id = p_user AND p_at > now() - interval '35 days';
$$;

CREATE OR REPLACE FUNCTION public.analytics_keep_run_places()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inside boolean := public.analytics_is_inside(OLD.is_component_execution, OLD.trigger_type);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.analytics_sync_state a WHERE a.name = 'days:counted') THEN
    RETURN OLD;
  END IF;
  INSERT INTO public.analytics_run_places (run, user_id, is_result, attempt)
  SELECT j.id, j.user_id, j.parent_job_id IS NULL AND NOT v_inside, OLD.id
  FROM public.jobs j
  WHERE j.workflow_execution_id = OLD.id AND j.created_at > now() - interval '35 days'
  ON CONFLICT (run) DO NOTHING;
  IF public.analytics_is_asked(OLD.is_component_execution, OLD.trigger_type) THEN
    PERFORM public.analytics_keep_ask(OLD.user_id, OLD.created_at);
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.analytics_keep_film_places()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- A film that is refused (no credits) has a row for a moment, as a run that is: nobody asked for anything.
  IF OLD.created_at > now() - interval '5 minutes' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM public.analytics_sync_state a WHERE a.name = 'days:counted') THEN
    INSERT INTO public.analytics_run_places (run, user_id, is_result, attempt)
    SELECT j.id, j.user_id, j.parent_job_id IS NULL, OLD.id
    FROM public.jobs j
    WHERE j.pipeline_id = OLD.id AND j.workflow_execution_id IS NULL AND j.created_at > now() - interval '35 days'
    ON CONFLICT (run) DO NOTHING;
    -- A film a workflow started is asked for by the workflow.
    IF OLD.workflow_execution_id IS NULL THEN
      PERFORM public.analytics_keep_ask(OLD.user_id, OLD.created_at);
    END IF;
  END IF;
  RETURN OLD;
END;
$$;

COMMENT ON FUNCTION public.analytics_keep_ask(uuid, timestamptz) IS
  'Keeps that an account asked for something that is deleted. Triggers only. Migration 870.';
COMMENT ON FUNCTION public.analytics_keep_run_places() IS
  'Keeps what the runs of a deleted workflow run were part of. Trigger only. Migration 870.';
COMMENT ON FUNCTION public.analytics_keep_film_places() IS
  'Keeps what the runs of a deleted film were part of. Trigger only. Migration 870.';

REVOKE ALL ON FUNCTION public.analytics_keep_ask(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_keep_ask(uuid, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_keep_ask(uuid, timestamptz) FROM authenticated;
REVOKE ALL ON FUNCTION public.analytics_keep_run_places() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_keep_run_places() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_keep_run_places() FROM authenticated;
REVOKE ALL ON FUNCTION public.analytics_keep_film_places() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_keep_film_places() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_keep_film_places() FROM authenticated;

-- An account that is deleted: what its deleted runs were counted as stays, without
-- whose they were, without the moment and without a word of its own. What its runs were
-- part of, and that it asked, go with it.
CREATE OR REPLACE FUNCTION public.analytics_unname_deleted_runs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.analytics_deleted_runs
  SET user_id = NULL, created_at = date_trunc('day', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', started_at = NULL, attempt = NULL,
      kind = public.analytics_kept_kind(kind), model = public.analytics_kept_model(model)
  WHERE user_id = OLD.id;
  DELETE FROM public.analytics_deleted_asks WHERE user_id = OLD.id;
  DELETE FROM public.analytics_run_places WHERE user_id = OLD.id;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.analytics_unname_deleted_runs() IS
  'Takes a deleted account off what its deleted runs were counted as. Trigger only. Migration 870.';

REVOKE ALL ON FUNCTION public.analytics_unname_deleted_runs() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_unname_deleted_runs() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_unname_deleted_runs() FROM authenticated;

CREATE OR REPLACE TRIGGER trg_analytics_unname_deleted_runs
  AFTER DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.analytics_unname_deleted_runs();

-- ── A step of a run, as it is made ─────────────────────────────────────────
-- What the engine runs over one of our own routes does not say of which run it is a
-- step; the call that asks for it does (lib/step-of-run.ts). Called once the runs are
-- there and before their request goes on, so nothing counts them as something else.
CREATE OR REPLACE FUNCTION public.analytics_place_run_steps(p_runs uuid[], p_execution uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.analytics_run_places (run, user_id, is_result, attempt)
  SELECT j.id, j.user_id,
         -- What a run that is gone still makes has nowhere to go: it is no result.
         j.parent_job_id IS NULL AND e.id IS NOT NULL AND NOT public.analytics_is_inside(e.is_component_execution, e.trigger_type),
         p_execution
  FROM public.jobs j
  LEFT JOIN public.workflow_executions e ON e.id = p_execution
  WHERE j.id = ANY (p_runs) AND (e.id IS NULL OR e.user_id = j.user_id)
    -- Where days are not counted, nothing would ever need it.
    AND EXISTS (SELECT 1 FROM public.analytics_sync_state a WHERE a.name = 'days:counted')
  -- One order for everyone who writes them.
  ORDER BY j.id
  ON CONFLICT (run) DO NOTHING;
$$;

-- The steps of the inside of another run from before that was kept: the run names them.
-- Of the runs of a range of days (p_to not included) that are the server's own, would be
-- results and were not kept, so it reads nothing where there are none; they are named by
-- a run that began in the range or in the day before it. Called before the range is
-- counted.
CREATE OR REPLACE FUNCTION public.analytics_place_steps(p_from date, p_to date, p_user uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '55s'
-- One account's runs are found by whose they are.
SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  v_from timestamptz := p_from::timestamp AT TIME ZONE 'UTC';
  v_to timestamptz := p_to::timestamp AT TIME ZONE 'UTC';
BEGIN
  WITH step AS MATERIALIZED (
    SELECT j.id, j.user_id
    FROM public.jobs j
    WHERE j.created_at >= v_from AND j.created_at < v_to AND (p_user IS NULL OR j.user_id = p_user)
      AND j.workflow_execution_id IS NULL AND j.pipeline_id IS NULL AND j.parent_job_id IS NULL
      -- A workflow's step, a component or an episode tool: a run names nothing else.
      AND (j.input_data ? 'node_id' OR j.provider IN ('component', 'use-case'))
      AND public.analytics_by_server(j.source, j.source_detail, j.mcp_client, j.input_data, j.submission_context)
      AND NOT EXISTS (SELECT 1 FROM public.analytics_run_places p WHERE p.run = j.id)
  ),
  -- Each run is read once, whatever the steps there are.
  named AS MATERIALIZED (
    SELECT x.user_id, n.run
    FROM public.workflow_executions x
    CROSS JOIN LATERAL public.analytics_named_runs(x.node_states) AS n(run)
    WHERE x.user_id IN (SELECT o.user_id FROM step o)
      AND x.created_at >= v_from - interval '1 day' AND x.created_at < v_to
      AND public.analytics_is_inside(x.is_component_execution, x.trigger_type)
  )
  INSERT INTO public.analytics_run_places (run, user_id, is_result)
  SELECT s.id, s.user_id, false
  FROM step s
  JOIN named ON named.run = s.id AND named.user_id = s.user_id
  -- One order for everyone who writes them.
  ORDER BY s.id
  ON CONFLICT (run) DO NOTHING;
END;
$$;

COMMENT ON FUNCTION public.analytics_place_run_steps(uuid[], uuid) IS
  'Keeps of which run some runs are steps, as they are made. Service role only. Migration 870.';
COMMENT ON FUNCTION public.analytics_place_steps(date, date, uuid) IS
  'Says of the steps that the inside of another run names that they are no results. Service role only. Migration 870.';

REVOKE ALL ON FUNCTION public.analytics_place_run_steps(uuid[], uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_place_run_steps(uuid[], uuid) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_place_run_steps(uuid[], uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_place_run_steps(uuid[], uuid) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_place_steps(date, date, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_place_steps(date, date, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_place_steps(date, date, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_place_steps(date, date, uuid) TO service_role;
