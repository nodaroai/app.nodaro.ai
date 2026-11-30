-- ============================================================================
-- 871 — customer analytics: how the days are counted (ee/analytics/facts/). What a
-- result, an attempt and an asking are, and what is kept of a run that is deleted,
-- is in migration 870.
--
-- 1. analytics_counted_runs(): every run there is, and every deleted one that is
--    still counted, as it is counted: the one place that says what a run was.
-- 2. analytics_refresh_customer_days() / analytics_refresh_model_days(): count
--    the days of a range again. A day nothing happened on has no row; a row
--    that is there is never removed.
-- 3. analytics_names(): the kinds of run and the models the days name.
-- 4. analytics_model_months(): what the runs of each month cost, by kind of
--    account.
--
-- Functions alone: no table is locked.
--
-- Read and run by the server only (service role).
-- ============================================================================
SET LOCAL lock_timeout = '2s';

-- ── A run as it is counted ──────────────────────────────────────────────────
-- Every run there is, and every deleted one and model call that is still counted.
-- The run that holds the credits of a message to the assistant is not in it, nor is
-- a request that may still be refused: what is counted is what would be kept. One
-- plain query, so a count of a range or of one account reads no more than that.
CREATE OR REPLACE FUNCTION public.analytics_counted_runs()
RETURNS TABLE (
  run uuid,
  user_id uuid,
  created_at timestamptz,
  started_at timestamptz,
  status text,
  job_type text,
  is_result boolean,
  attempt uuid,
  asked boolean,
  lane text,
  kind text,
  model text,
  lane_wait_ms bigint,
  cost_usd numeric,
  error text
)
LANGUAGE sql
STABLE
AS $$
  SELECT j.id, j.user_id, j.created_at, j.started_at, j.status, j.job_type,
         CASE
           WHEN p.run IS NOT NULL THEN p.is_result
           WHEN j.parent_job_id IS NOT NULL OR public.analytics_is_pack(j.provider) OR public.analytics_is_inside(e.is_component_execution, e.trigger_type) THEN false
           -- The server's own, that says no run.
           WHEN j.workflow_execution_id IS NULL AND j.pipeline_id IS NULL AND public.analytics_by_server(j.source, j.source_detail, j.mcp_client, j.input_data, j.submission_context)
             THEN public.analytics_is_server_result(j.input_data, j.provider, j.source_detail)
           ELSE true
         END,
         coalesce(p.attempt, j.workflow_execution_id, j.pipeline_id,
                  CASE WHEN NOT public.analytics_by_server(j.source, j.source_detail, j.mcp_client, j.input_data, j.submission_context) THEN j.id END),
         -- Alone, and not by the server: what a workflow or a film runs is asked for by it.
         j.parent_job_id IS NULL AND p.run IS NULL AND j.workflow_execution_id IS NULL AND j.pipeline_id IS NULL
           AND NOT public.analytics_by_server(j.source, j.source_detail, j.mcp_client, j.input_data, j.submission_context),
         public.analytics_run_lane(j.provider_kind, j.provider),
         public.analytics_run_kind(j.input_data, j.job_type),
         public.analytics_run_model(j.input_data, j.provider),
         coalesce(j.lane_wait_ms, 0), public.analytics_cost(j.provider_cost), left(j.error_message, 500)
  FROM public.jobs j
  LEFT JOIN public.workflow_executions e ON e.id = j.workflow_execution_id
  LEFT JOIN public.analytics_run_places p ON p.run = j.id
  WHERE j.provider_kind IS DISTINCT FROM 'copilot-turn' AND public.analytics_has_happened(j.status, j.started_at, j.created_at)
  UNION ALL
  SELECT NULL::uuid, d.user_id, d.created_at, d.started_at, d.status, d.job_type, d.is_result, d.attempt, d.asked,
         d.lane, d.kind, d.model, d.lane_wait_ms, d.cost_usd, NULL::text
  FROM public.analytics_deleted_runs d;
$$;

COMMENT ON FUNCTION public.analytics_counted_runs() IS
  'Every run, and every deleted one that is still counted, as it is counted. Service role only. Migration 871.';

REVOKE ALL ON FUNCTION public.analytics_counted_runs() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_counted_runs() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_counted_runs() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_counted_runs() TO service_role;

-- Whether a workflow's run was asked for by the account: by hand, through an assistant, through the API, or as an app's.
CREATE OR REPLACE FUNCTION public.analytics_is_asked(p_component boolean, p_trigger text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_component IS NOT TRUE AND p_trigger IN ('manual', 'mcp', 'api', 'app_run');
$$;

-- Whether a workflow is somebody's, and not one the app made by itself: the demo, an assistant's monthly hub and its conversations.
CREATE OR REPLACE FUNCTION public.analytics_is_own_workflow(p_settings jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NOT coalesce(p_settings ?| ARRAY['demoSeed', 'mcpHub', 'mcpConversation'], false);
$$;

COMMENT ON FUNCTION public.analytics_is_asked(boolean, text) IS 'Whether a workflow''s run was asked for by the account itself. Service role only. Migration 871.';
COMMENT ON FUNCTION public.analytics_is_own_workflow(jsonb) IS 'Whether a workflow was made by its person, not by the app. Service role only. Migration 871.';

REVOKE ALL ON FUNCTION public.analytics_is_asked(boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_is_asked(boolean, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_is_asked(boolean, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_is_asked(boolean, text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_is_own_workflow(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_is_own_workflow(jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_is_own_workflow(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_is_own_workflow(jsonb) TO service_role;

-- ── A customer's day ────────────────────────────────────────────────────────
-- p_from and p_to are days (UTC), p_to not included. The media types say which
-- kinds of run make an image, a video or sound (lib/job-media-kind.ts). p_user
-- counts one account's days only: an admin who opens its page sees today. Called after
-- analytics_place_steps() of the same range.
CREATE OR REPLACE FUNCTION public.analytics_refresh_customer_days(
  p_from date,
  p_to date,
  p_image_types text[],
  p_video_types text[],
  p_audio_types text[],
  p_user uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '55s'
-- One account's count reads that account: a plan made for everyone's would read them all.
SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  v_from timestamptz := p_from::timestamp AT TIME ZONE 'UTC';
  v_to timestamptz := p_to::timestamp AT TIME ZONE 'UTC';
  -- A run that is picked up again after a restart starts again: longer than this is no wait for a slot.
  c_longest_wait constant interval := '2 hours';
  -- No visit is longer than this, whatever a browser's clock says; and a day holds no more than it can.
  c_visit_cap constant integer := 43200;
  c_most_seconds constant integer := 2147483647;
  c_most_usd constant numeric := 99999999;
  c_tries constant integer := 3;
  v_rows integer;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to THEN
    RETURN 0;
  END IF;

  FOR v_try IN 1..c_tries LOOP
  BEGIN
  WITH run AS (
    SELECT r.user_id,
           (r.created_at AT TIME ZONE 'UTC')::date AS day,
           r.created_at, r.status, r.job_type, r.is_result, r.attempt, r.asked, r.cost_usd AS cost,
           -- The queue's own figure where it parked the run; else until it started.
           CASE
             WHEN r.lane_wait_ms > 0 THEN r.lane_wait_ms
             WHEN r.started_at - r.created_at <= c_longest_wait THEN greatest((extract(epoch FROM r.started_at - r.created_at) * 1000)::bigint, 0)
           END AS waited
    FROM public.analytics_counted_runs() r
    WHERE r.created_at >= v_from AND r.created_at < v_to AND r.user_id IS NOT NULL AND (p_user IS NULL OR r.user_id = p_user)
  ),
  run_days AS (
    SELECT user_id, day,
           count(*) FILTER (WHERE is_result) AS runs,
           count(*) FILTER (WHERE is_result AND status = 'completed') AS succeeded,
           count(*) FILTER (WHERE is_result AND status = 'failed') AS failed,
           count(*) FILTER (WHERE is_result AND status = 'completed' AND job_type = ANY (p_image_types)) AS images,
           count(*) FILTER (WHERE is_result AND status = 'completed' AND job_type = ANY (p_video_types)) AS videos,
           count(*) FILTER (WHERE is_result AND status = 'completed' AND job_type = ANY (p_audio_types)) AS audio,
           count(*) FILTER (WHERE is_result AND waited IS NOT NULL) AS waited_runs,
           coalesce(sum(waited) FILTER (WHERE is_result), 0) AS wait_ms,
           sum(cost) AS cost
    FROM run
    GROUP BY user_id, day
  ),
  asking AS (
    SELECT r.user_id, r.day, count(*) AS times FROM run r WHERE r.asked GROUP BY 1, 2
    UNION ALL
    SELECT e.user_id, (e.created_at AT TIME ZONE 'UTC')::date, count(*)
    FROM public.workflow_executions e
    WHERE e.created_at >= v_from AND e.created_at < v_to AND (p_user IS NULL OR e.user_id = p_user)
      AND public.analytics_is_asked(e.is_component_execution, e.trigger_type)
    GROUP BY 1, 2
    UNION ALL
    -- A film a workflow started is asked for by the workflow.
    SELECT f.user_id, (f.created_at AT TIME ZONE 'UTC')::date, count(*)
    FROM public.pipelines f
    WHERE f.created_at >= v_from AND f.created_at < v_to AND f.workflow_execution_id IS NULL AND (p_user IS NULL OR f.user_id = p_user)
    GROUP BY 1, 2
    UNION ALL
    SELECT a.user_id, (a.asked_at AT TIME ZONE 'UTC')::date, count(*)
    FROM public.analytics_deleted_asks a
    WHERE a.asked_at >= v_from AND a.asked_at < v_to AND (p_user IS NULL OR a.user_id = p_user)
    GROUP BY 1, 2
  ),
  asked_days AS (
    SELECT user_id, day, sum(times) AS asked
    FROM asking
    WHERE user_id IS NOT NULL
    GROUP BY user_id, day
  ),
  attempts AS (
    SELECT user_id, day, attempt, bool_or(status = 'completed') AS worked, max(created_at) AS at
    FROM run
    WHERE is_result AND attempt IS NOT NULL AND status IN ('completed', 'failed')
    GROUP BY user_id, day, attempt
  ),
  ended AS (
    SELECT user_id, day, worked, row_number() OVER (PARTITION BY user_id, day ORDER BY at DESC, attempt DESC) AS nth
    FROM attempts
  ),
  streaks AS (
    SELECT user_id, day, coalesce(min(nth) FILTER (WHERE worked) - 1, count(*)) AS failed_in_a_row
    FROM ended
    GROUP BY user_id, day
  ),
  used AS (
    SELECT u.user_id, (u.created_at AT TIME ZONE 'UTC')::date AS day,
           sum(coalesce(u.credits_charged, u.credits_used, 0)) AS credits,
           -- What its organization paid for is no use of its own credits.
           sum(coalesce(u.credits_charged, u.credits_used, 0)) FILTER (WHERE u.org_id IS NULL) AS own_credits
    FROM public.usage_logs u
    WHERE u.created_at >= v_from AND u.created_at < v_to AND u.user_id IS NOT NULL AND u.status = 'committed' AND (p_user IS NULL OR u.user_id = p_user)
    GROUP BY 1, 2
  ),
  other_cost AS (
    SELECT c.user_id, (c.started_at AT TIME ZONE 'UTC')::date AS day, sum(public.analytics_cost(c.cost_usd)) AS cost
    FROM public.copilot_turns c
    WHERE c.started_at >= v_from AND c.started_at < v_to AND c.user_id IS NOT NULL AND (p_user IS NULL OR c.user_id = p_user)
    GROUP BY 1, 2
    UNION ALL
    SELECT l.user_id, (l.created_at AT TIME ZONE 'UTC')::date, sum(public.analytics_cost(l.cost_usd))
    FROM public.llm_calls l
    WHERE l.created_at >= v_from AND l.created_at < v_to AND l.user_id IS NOT NULL AND (p_user IS NULL OR l.user_id = p_user)
    GROUP BY 1, 2
  ),
  step AS (
    SELECT s.owner_id AS user_id, (s.created_at AT TIME ZONE 'UTC')::date AS day, 1 AS shares, 0 AS workflows, 0 AS from_template, 0 AS invites
    FROM public.share_links s
    WHERE s.created_at >= v_from AND s.created_at < v_to AND (p_user IS NULL OR s.owner_id = p_user)
    UNION ALL
    SELECT w.user_id, (w.created_at AT TIME ZONE 'UTC')::date, 0, 1, CASE WHEN w.template_id IS NULL THEN 0 ELSE 1 END, 0
    FROM public.workflows w
    WHERE w.created_at >= v_from AND w.created_at < v_to AND (p_user IS NULL OR w.user_id = p_user) AND public.analytics_is_own_workflow(w.settings)
      -- One the assistant was opened with, and nothing was written to it.
      AND NOT EXISTS (SELECT 1 FROM public.copilot_threads t WHERE t.workflow_id = w.id AND t.created_workflow AND t.user_turn_count = 0)
    UNION ALL
    SELECT i.invited_by, (i.created_at AT TIME ZONE 'UTC')::date, 0, 0, 0, 1
    FROM public.invitations i
    WHERE i.created_at >= v_from AND i.created_at < v_to AND i.invited_by IS NOT NULL AND (p_user IS NULL OR i.invited_by = p_user)
  ),
  step_days AS (
    SELECT user_id, day, sum(shares) AS shares, sum(workflows) AS workflows, sum(from_template) AS from_template, sum(invites) AS invites
    FROM step
    WHERE user_id IS NOT NULL
    GROUP BY user_id, day
  ),
  visit_days AS (
    SELECT v.user_id, (v.started_at AT TIME ZONE 'UTC')::date AS day,
           count(*) AS visits,
           least(sum(least(greatest(extract(epoch FROM v.last_seen_at - v.started_at), 0), c_visit_cap)), c_most_seconds)::integer AS seconds
    FROM public.visitor_sessions v
    WHERE v.started_at >= v_from AND v.started_at < v_to AND v.user_id IS NOT NULL AND v.site NOT LIKE 'next.%' AND (p_user IS NULL OR v.user_id = p_user)
    GROUP BY 1, 2
  ),
  days AS (
    SELECT user_id, day FROM run_days
    UNION SELECT user_id, day FROM asked_days
    UNION SELECT user_id, day FROM used
    UNION SELECT user_id, day FROM other_cost
    UNION SELECT user_id, day FROM step_days
    UNION SELECT user_id, day FROM visit_days
  )
  INSERT INTO public.customer_days AS t (
    user_id, day, asked, runs, succeeded, failed, images, videos, audio, failed_in_a_row, waited_runs, wait_ms,
    credits_used, own_credits_used, cost_usd, shares, workflows, from_template, invites, visits, visit_seconds, updated_at
  )
  SELECT d.user_id, d.day,
         coalesce(k.asked, 0), coalesce(r.runs, 0), coalesce(r.succeeded, 0), coalesce(r.failed, 0),
         coalesce(r.images, 0), coalesce(r.videos, 0), coalesce(r.audio, 0),
         coalesce(s.failed_in_a_row, 0), coalesce(r.waited_runs, 0), coalesce(r.wait_ms, 0),
         coalesce(u.credits, 0), coalesce(u.own_credits, 0),
         least(coalesce(r.cost, 0) + coalesce((SELECT sum(o.cost) FROM other_cost o WHERE o.user_id = d.user_id AND o.day = d.day), 0), c_most_usd),
         coalesce(p.shares, 0), coalesce(p.workflows, 0), coalesce(p.from_template, 0), coalesce(p.invites, 0),
         coalesce(v.visits, 0), coalesce(v.seconds, 0),
         now()
  FROM days d
  -- An account deleted meanwhile has no day to keep.
  JOIN public.profiles a ON a.id = d.user_id
  LEFT JOIN run_days r ON r.user_id = d.user_id AND r.day = d.day
  LEFT JOIN asked_days k ON k.user_id = d.user_id AND k.day = d.day
  LEFT JOIN streaks s ON s.user_id = d.user_id AND s.day = d.day
  LEFT JOIN used u ON u.user_id = d.user_id AND u.day = d.day
  LEFT JOIN step_days p ON p.user_id = d.user_id AND p.day = d.day
  LEFT JOIN visit_days v ON v.user_id = d.user_id AND v.day = d.day
  -- One order for everyone who counts, so two counts never wait for each other.
  ORDER BY d.user_id, d.day
  -- The account is held before any of its days: one that is being deleted is waited for and
  -- left out, and never waits for a day this count holds while the count waits for it.
  FOR KEY SHARE OF a
  ON CONFLICT (user_id, day) DO UPDATE SET
    -- Fewer runs than were counted before: the rest was deleted before it could be kept. What was counted of the runs stays.
    runs = greatest(t.runs, EXCLUDED.runs),
    succeeded = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.succeeded ELSE t.succeeded END,
    failed = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.failed ELSE t.failed END,
    images = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.images ELSE t.images END,
    videos = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.videos ELSE t.videos END,
    audio = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.audio ELSE t.audio END,
    failed_in_a_row = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.failed_in_a_row ELSE t.failed_in_a_row END,
    waited_runs = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.waited_runs ELSE t.waited_runs END,
    wait_ms = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.wait_ms ELSE t.wait_ms END,
    cost_usd = CASE WHEN EXCLUDED.runs >= t.runs THEN EXCLUDED.cost_usd ELSE greatest(t.cost_usd, EXCLUDED.cost_usd) END,
    credits_used = EXCLUDED.credits_used, own_credits_used = EXCLUDED.own_credits_used,
    -- A share, a workflow or an invitation that was deleted did happen.
    asked = greatest(t.asked, EXCLUDED.asked), shares = greatest(t.shares, EXCLUDED.shares), workflows = greatest(t.workflows, EXCLUDED.workflows),
    from_template = greatest(t.from_template, EXCLUDED.from_template), invites = greatest(t.invites, EXCLUDED.invites),
    visits = EXCLUDED.visits, visit_seconds = EXCLUDED.visit_seconds,
    updated_at = now();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
  EXCEPTION WHEN foreign_key_violation OR deadlock_detected THEN
    -- An account was deleted while it was being counted: the next look does not see it.
    IF v_try = c_tries THEN
      RAISE;
    END IF;
  END;
  END LOOP;
  RETURN 0;
END;
$$;

COMMENT ON FUNCTION public.analytics_refresh_customer_days(date, date, text[], text[], text[], uuid) IS
  'Counts the customer days of a range again (p_to not included). Service role only. Migration 871.';

REVOKE ALL ON FUNCTION public.analytics_refresh_customer_days(date, date, text[], text[], text[], uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_refresh_customer_days(date, date, text[], text[], text[], uuid) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_refresh_customer_days(date, date, text[], text[], text[], uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_refresh_customer_days(date, date, text[], text[], text[], uuid) TO service_role;

-- ── A model's day ───────────────────────────────────────────────────────────
-- p_internal: the company's own accounts (lib/internal-accounts.ts). p_kinds and
-- p_models: the kinds of run and the models the app's own lists have
-- (ee/analytics/known-names.ts). A run says what it is by what a request said, so
-- any other name is somebody's own words, and is "other" in a day, however many
-- runs say it.
CREATE OR REPLACE FUNCTION public.analytics_refresh_model_days(p_from date, p_to date, p_internal uuid[] DEFAULT '{}', p_kinds text[] DEFAULT NULL, p_models text[] DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '55s'
SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  v_from timestamptz := p_from::timestamp AT TIME ZONE 'UTC';
  v_to timestamptz := p_to::timestamp AT TIME ZONE 'UTC';
  c_most_usd constant numeric := 99999999;
  -- When it began to count, with nobody counting beside it.
  v_at timestamptz;
  v_rows integer;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to THEN
    RETURN 0;
  END IF;

  -- One count at a time: of two, the older would write over the newer, and leave what only the newer filed.
  PERFORM pg_advisory_xact_lock(hashtextextended('analytics_refresh_model_days', 0));
  v_at := clock_timestamp();

  WITH run AS (
    SELECT r.created_at AS at, r.user_id, r.lane, r.kind, r.model, r.status, r.cost_usd AS cost
    FROM public.analytics_counted_runs() r
    WHERE r.created_at >= v_from AND r.created_at < v_to
    UNION ALL
    SELECT c.started_at, c.user_id, public.analytics_call_lane(c.lane), 'copilot-turn', left(c.model_id, 120),
           CASE WHEN c.status = 'failed' THEN 'failed' ELSE 'completed' END, public.analytics_cost(c.cost_usd)
    FROM public.copilot_turns c
    WHERE c.started_at >= v_from AND c.started_at < v_to
    UNION ALL
    SELECT l.created_at, l.user_id, public.analytics_call_lane(l.lane), 'pipeline-call', left(l.model_id, 120),
           CASE WHEN l.success THEN 'completed' ELSE 'failed' END, public.analytics_cost(l.cost_usd)
    FROM public.llm_calls l
    WHERE l.created_at >= v_from AND l.created_at < v_to
  ),
  kinds AS (
    SELECT r.kind AS name FROM run r WHERE p_kinds IS NULL OR r.kind = 'unknown' OR r.kind = ANY (p_kinds) GROUP BY r.kind
  ),
  models AS (
    SELECT r.model AS name FROM run r WHERE p_models IS NULL OR r.model = 'unknown' OR r.model = ANY (p_models) GROUP BY r.model
  ),
  fresh AS (
    SELECT (r.at AT TIME ZONE 'UTC')::date AS day, r.lane, coalesce(k.name, 'other') AS kind, coalesce(m.name, 'other') AS model,
           CASE WHEN r.user_id IS NULL THEN 'none' WHEN r.user_id = ANY (p_internal) THEN 'internal' ELSE 'customer' END AS account,
           count(*) AS runs, count(*) FILTER (WHERE r.status = 'completed') AS succeeded, count(*) FILTER (WHERE r.status = 'failed') AS failed, least(sum(r.cost), c_most_usd) AS cost
    FROM run r
    LEFT JOIN kinds k ON k.name = r.kind
    LEFT JOIN models m ON m.name = r.model
    GROUP BY 1, 2, 3, 4, 5
  ),
  counted AS (
    SELECT m.day, sum(m.runs) AS runs FROM public.model_days m WHERE m.day >= p_from AND m.day < p_to GROUP BY m.day
  ),
  -- A day with fewer runs than were counted before stays as it was counted.
  whole AS (
    SELECT f.day
    FROM fresh f
    LEFT JOIN counted c ON c.day = f.day
    GROUP BY f.day, c.runs
    HAVING sum(f.runs) >= coalesce(c.runs, 0)
  )
  INSERT INTO public.model_days AS t (day, lane, kind, model, account, runs, succeeded, failed, cost_usd, updated_at)
  SELECT f.day, f.lane, f.kind, f.model, f.account, f.runs, f.succeeded, f.failed, f.cost, v_at
  FROM fresh f
  JOIN whole w ON w.day = f.day
  ORDER BY f.day, f.lane, f.kind, f.model, f.account
  ON CONFLICT (day, lane, kind, model, account) DO UPDATE SET
    runs = EXCLUDED.runs, succeeded = EXCLUDED.succeeded, failed = EXCLUDED.failed, cost_usd = EXCLUDED.cost_usd, updated_at = v_at;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  -- A run is filed under the model it was resolved to once it is: in a day
  -- counted just now, what it was filed under before is gone.
  DELETE FROM public.model_days m
  WHERE m.day >= p_from AND m.day < p_to AND m.updated_at < v_at
    AND EXISTS (SELECT 1 FROM public.model_days n WHERE n.day = m.day AND n.updated_at = v_at);
  RETURN v_rows;
END;
$$;

COMMENT ON FUNCTION public.analytics_refresh_model_days(date, date, uuid[], text[], text[]) IS
  'Counts the model days of a range again (p_to not included). Service role only. Migration 871.';

REVOKE ALL ON FUNCTION public.analytics_refresh_model_days(date, date, uuid[], text[], text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_refresh_model_days(date, date, uuid[], text[], text[]) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_refresh_model_days(date, date, uuid[], text[], text[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_refresh_model_days(date, date, uuid[], text[], text[]) TO service_role;

-- ── The names there are ─────────────────────────────────────────────────────
-- The kinds of run and the models the days name: what may be told of a run.
CREATE OR REPLACE FUNCTION public.analytics_names()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'kinds', coalesce((SELECT jsonb_agg(DISTINCT m.kind) FROM public.model_days m), '[]'::jsonb),
    'models', coalesce((SELECT jsonb_agg(DISTINCT m.model) FROM public.model_days m), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.analytics_names() IS
  'The kinds of run and the models the model days name. Service role only. Migration 871.';

REVOKE ALL ON FUNCTION public.analytics_names() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_names() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_names() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_names() TO service_role;

-- ── What a month's runs cost ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_model_months()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('month', m.month, 'account', m.account, 'usd', m.usd) ORDER BY m.month, m.account), '[]'::jsonb)
  FROM (
    SELECT to_char(d.day, 'YYYY-MM') AS month, d.account, sum(d.cost_usd) AS usd
    FROM public.model_days d
    GROUP BY 1, 2
  ) m;
$$;

COMMENT ON FUNCTION public.analytics_model_months() IS
  'What the runs of each month cost, by kind of account. Service role only. Migration 871.';

REVOKE ALL ON FUNCTION public.analytics_model_months() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_model_months() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_model_months() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_model_months() TO service_role;
