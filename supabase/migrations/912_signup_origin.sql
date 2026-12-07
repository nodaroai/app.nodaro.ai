-- ============================================================================
-- Where an account signed up: the site, the kind of page and the tool its
-- sign-up started from, written once by POST /v1/profile/signup-origin in the
-- first hour of the account.
--
--   signup_site       - the site of the page (its `Origin`, as the site steps
--                       file it: `next.` dropped, www.nodaro.ai folded into
--                       nodaro.ai), e.g. 'tools.nodaro.ai'.
--   signup_page_kind  - what kind of page it was, as the page says it
--                       (lower-case letters, digits and dashes, 1-40).
--   signup_tool       - the tool the page is about, as the page says it, or
--                       NULL for a page about no one tool (same characters, 1-60).
--   signup_origin_at  - when it was written. Set once: a later call changes
--                       nothing.
--
-- The page and tool are what the page reported, bounded by the route's charset;
-- the site is the request's own `Origin`. The browser cannot write these
-- columns (598 left it only last_workspace_id), so the route is their only
-- writer.
--
-- The account funnel (891) files an account under the product of its first
-- project, and under 'unknown' when it has none. Such an account is now filed
-- under the tool it signed up on, else the site, and 'unknown' only when
-- neither was written: the rule of ee/notifications/signup-product.ts. The
-- funnel's products list follows, since it is read from the same rows.
--
-- One ALTER of profiles (new nullable columns: no rewrite, no scan) and one
-- function redefined with its signature and result unchanged.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS signup_site text,
  ADD COLUMN IF NOT EXISTS signup_page_kind text,
  ADD COLUMN IF NOT EXISTS signup_tool text,
  ADD COLUMN IF NOT EXISTS signup_origin_at timestamptz;

COMMENT ON COLUMN public.profiles.signup_site IS
  'The site the account signed up on, from the request Origin (next. dropped, www.nodaro.ai folded into nodaro.ai). Written once by POST /v1/profile/signup-origin. Migration 912.';
COMMENT ON COLUMN public.profiles.signup_page_kind IS
  'The kind of page the account signed up from, as the page reported it (^[a-z0-9-]{1,40}$). Written once with signup_site. Migration 912.';
COMMENT ON COLUMN public.profiles.signup_tool IS
  'The tool the sign-up page was about, as the page reported it (^[a-z0-9-]{1,60}$), or NULL. Written once with signup_site. Migration 912.';
COMMENT ON COLUMN public.profiles.signup_origin_at IS
  'When the sign-up origin was written; set once, in the first hour of the account. Migration 912.';

-- 891's function, the cohort reading the two new columns and the product
-- falling back to them for an account with no project.
CREATE OR REPLACE FUNCTION public.funnel_account_facts(
  p_from timestamptz,
  p_to timestamptz,
  p_window_days integer,
  p_internal uuid[] DEFAULT '{}'
)
RETURNS TABLE (
  user_id uuid,
  created_at timestamptz,
  until timestamptz,
  week date,
  product text,
  withheld boolean,
  offer_shown boolean,
  granted_at timestamptz,
  generated_at timestamptz,
  pricing_at timestamptz,
  checkout_at timestamptz,
  paid_at timestamptz
)
LANGUAGE sql
STABLE
AS $$
  WITH cohort AS MATERIALIZED (
    SELECT p.id, p.created_at,
           -- Hours, not days: N days of 24 hours, whatever the session's time zone says about a clock change.
           p.created_at + make_interval(hours => 24 * greatest(coalesce(p_window_days, 0), 0)) AS until,
           p.free_grant_state = 'withheld' AS withheld,
           (coalesce(p.welcome_offer_shown_count, 0) > 0 OR p.welcome_offer_seen_at IS NOT NULL) AS offer_shown,
           p.signup_tool, p.signup_site
    FROM public.profiles p
    WHERE p.created_at >= p_from AND p.created_at < p_to
      AND p.id <> ALL (coalesce(p_internal, '{}'))
  )
  SELECT c.id, c.created_at, c.until,
         date_trunc('week', c.created_at AT TIME ZONE 'Asia/Jerusalem')::date,
         -- No project: the tool it signed up on, else the site, else 'unknown' (ee/notifications/signup-product.ts).
         CASE WHEN fp.has IS NULL THEN coalesce(c.signup_tool, c.signup_site, 'unknown') ELSE coalesce(fp.app_slug, 'app') END,
         coalesce(c.withheld, false),
         c.offer_shown,
         (SELECT min(t.created_at) FROM public.credit_transactions t
          WHERE t.user_id = c.id AND t.source = 'signup_grant' AND t.created_at >= c.created_at),
         fr.generated_at,
         ev.pricing_at, ev.checkout_at, ev.paid_at
  FROM cohort c
  LEFT JOIN LATERAL (
    SELECT true AS has, pr.app_slug
    FROM public.projects pr
    WHERE pr.user_id = c.id AND pr.is_default IS NOT TRUE
    ORDER BY pr.created_at
    LIMIT 1
  ) fp ON true
  -- The first thing the account asked for itself, by the rule of 871's `asking`: the earliest of
  -- its own runs, the workflow runs it started (by hand, through an assistant, through the API, or
  -- as an app's run), the films it started that no workflow started, and what it asked for that
  -- has been deleted since. Each is read through its per-account index from sign-up on, never in
  -- full.
  --
  -- Its own runs: the counted runs are a union whose kept-runs branch joins, so neither a min()
  -- nor an ORDER BY ... LIMIT 1 over them can stop early: the planner reads every run since
  -- sign-up and sorts. So the account's jobs are walked in time order through its
  -- (user_id, created_at) index, and each is asked of analytics_counted_runs() by its id (one
  -- lookup by primary key) until the first that it counts as asked for. A job that is a sub-step,
  -- or belongs to a workflow's run or a film, is never one asked for alone (871), so those are
  -- passed over before the lookup: an account that only runs workflows does not walk every job.
  -- What a counted, asked-for run is stays said there alone.
  LEFT JOIN LATERAL (
    SELECT least(
      (SELECT j.created_at
       FROM public.jobs j
       WHERE j.user_id = c.id AND j.created_at >= c.created_at
         AND j.parent_job_id IS NULL AND j.workflow_execution_id IS NULL AND j.pipeline_id IS NULL
         AND coalesce((SELECT r.asked FROM public.analytics_counted_runs() r WHERE r.run = j.id LIMIT 1), false)
       ORDER BY j.created_at
       LIMIT 1),
      -- A run whose job was deleted is no job: kept in the deleted runs, still counted (871).
      (SELECT min(d.created_at)
       FROM public.analytics_deleted_runs d
       WHERE d.user_id = c.id AND d.asked AND d.created_at >= c.created_at),
      (SELECT min(w.created_at)
       FROM public.workflow_executions w
       WHERE w.user_id = c.id AND w.created_at >= c.created_at
         AND public.analytics_is_asked(w.is_component_execution, w.trigger_type)),
      -- A film a workflow started is asked for by the workflow.
      (SELECT min(fl.created_at)
       FROM public.pipelines fl
       WHERE fl.user_id = c.id AND fl.created_at >= c.created_at AND fl.workflow_execution_id IS NULL),
      (SELECT min(a.asked_at)
       FROM public.analytics_deleted_asks a
       WHERE a.user_id = c.id AND a.asked_at >= c.created_at)
    ) AS generated_at
  ) fr ON true
  LEFT JOIN LATERAL (
    SELECT min(e.at) FILTER (WHERE e.name = 'pricing_opened') AS pricing_at,
           min(e.at) FILTER (WHERE e.name = 'checkout_started' AND coalesce(e.props ->> 'livemode', '') <> 'false') AS checkout_at,
           min(e.at) FILTER (WHERE e.name = 'paid') AS paid_at
    FROM public.journey_events e
    WHERE e.user_id = c.id AND e.at >= c.created_at
      AND e.name IN ('pricing_opened', 'checkout_started', 'paid')
  ) ev ON true;
$$;

COMMENT ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) IS
  'One row per account that signed up in a range (internal ones left out): when it first reached each funnel step after signing up, and its product (its first project''s, else the tool or site it signed up on, else unknown). Service role only. Migrations 891, 912.';

REVOKE ALL ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) FROM anon;
REVOKE ALL ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) TO service_role;
