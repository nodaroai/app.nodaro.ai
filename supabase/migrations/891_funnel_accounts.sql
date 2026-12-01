-- ============================================================================
-- The admin funnel over the accounts themselves: every account's path from
-- sign-up to payment, read from the account records, whatever its visitor
-- answered about cookies (the visitor funnel of 796 sees only who allowed them).
--
-- The cohort is the accounts that signed up in a range (profiles.created_at in
-- [p_from, p_to)), the company's own accounts (p_internal) left out. Each step
-- is counted twice: WITHIN p_window_days days of signing up (at >= created_at
-- and at < created_at + p_window_days times 24 hours), so an older week is not flattered
-- by the time it had, and EVER (the same test without the window's end). Each
-- step is counted on its own (an account that paid without taking the free
-- credits still counts as paid).
--
--   signed_up         - the accounts of the cohort.
--   credits_granted   - a sign-up grant line in the credit ledger
--                       (credit_transactions.source = 'signup_grant').
--   credits_withheld  - the grant was withheld by the abuse check
--                       (profiles.free_grant_state = 'withheld').
--   offer_not_taken   - the welcome offer was shown (welcome_offer_shown_count
--                       > 0 or welcome_offer_seen_at set) and no grant line.
--   first_generation  - the first thing the account asked for itself, by the
--                       rule the customer numbers count asks by (871): a run
--                       of its own, a workflow run it started (by hand,
--                       through an assistant, through the API, or an app's
--                       run), a film no workflow started, or one of those
--                       deleted since. A workflow's step, a sub-step, a
--                       component's run, a scheduled or webhook run and the
--                       server's own run are not.
--   pricing_opened    - a 'pricing_opened' journey step.
--   checkout_started  - a 'checkout_started' journey step that is not marked
--                       test mode (props.livemode = false). Steps written before
--                       the mark existed carry none and are counted.
--   paid              - a 'paid' journey step, a live payment or one
--                       backfilled from the credit ledger.
--   revenue           - what the payments within the window came to, per
--                       currency, gross: only the steps journey_source_groups()
--                       counts (797), keyed 'paid:...' and not backfilled from
--                       the credit ledger (a backfilled step has no amount of
--                       its own to trust).
--   unfinished        - the accounts whose N days have not all passed yet: their
--                       steps can still grow.
--   products          - the products the range's accounts signed up on, for the
--                       filter: the app_slug of the earliest non-default project
--                       ('app' for one with no slug, 'unknown' with no project),
--                       the rule of ee/notifications/signup-product.ts.
--
-- 1. funnel_account_facts(): one row per account of the range, with when it
--    first reached each step after signing up. The other two read it.
-- 2. funnel_accounts(): the steps of the range's accounts, optionally of one
--    product.
-- 3. funnel_account_weeks(): the steps per sign-up week, a week starting on
--    Monday in Israel time, as the weekly summary counts them. The range is
--    widened to whole weeks (from the Monday at or before p_from to the Monday
--    at or after p_to), so no row is a part of a week.
-- 4. funnel_steps_since(): from when each step read from the journey is
--    written at all (the first row of its kind), so the page can say a step
--    is counted only since then instead of reading its absence as nobody.
--    Every number says what it counts and since when.
--
-- Functions alone: no table is locked.
--
-- Read by the admin panel through the backend only: service role.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

-- Plain SQL, so the planner reads it into the query that calls it. Each
-- account's steps are looked up by that account (the cohort is a few hundred to
-- a few thousand rows): the runs, the ledger and the journey are read through
-- their per-account indexes, never in full.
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
           (coalesce(p.welcome_offer_shown_count, 0) > 0 OR p.welcome_offer_seen_at IS NOT NULL) AS offer_shown
    FROM public.profiles p
    WHERE p.created_at >= p_from AND p.created_at < p_to
      AND p.id <> ALL (coalesce(p_internal, '{}'))
  )
  SELECT c.id, c.created_at, c.until,
         date_trunc('week', c.created_at AT TIME ZONE 'Asia/Jerusalem')::date,
         CASE WHEN fp.has IS NULL THEN 'unknown' ELSE coalesce(fp.app_slug, 'app') END,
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
  'One row per account that signed up in a range (internal ones left out): when it first reached each funnel step after signing up. Service role only. Migration 891.';

REVOKE ALL ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) FROM anon;
REVOKE ALL ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_account_facts(timestamptz, timestamptz, integer, uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.funnel_accounts(
  p_from timestamptz,
  p_to timestamptz,
  p_window_days integer,
  p_internal uuid[] DEFAULT '{}',
  p_product text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH everyone AS MATERIALIZED (
    SELECT * FROM public.funnel_account_facts(p_from, p_to, p_window_days, p_internal)
  ),
  f AS (
    SELECT * FROM everyone e WHERE p_product IS NULL OR e.product = p_product
  ),
  revenue AS (
    SELECT lower(coalesce(e.props ->> 'currency', 'usd')) AS currency,
           sum(CASE WHEN (e.props ->> 'amount') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (e.props ->> 'amount')::numeric ELSE 0 END) AS amount
    FROM f
    JOIN public.journey_events e ON e.user_id = f.user_id
    WHERE e.name = 'paid'
      AND e.at >= f.created_at AND e.at < f.until
      AND e.once_key LIKE 'paid:%'
      AND e.once_key NOT LIKE 'paid:ledger:%'
      AND coalesce(e.props ->> 'backfilled', 'false') <> 'true'
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'signed_up', count(*),
    'credits_granted', count(*) FILTER (WHERE f.granted_at < f.until),
    'credits_withheld', count(*) FILTER (WHERE f.withheld),
    'offer_not_taken', count(*) FILTER (WHERE f.offer_shown AND NOT coalesce(f.granted_at < f.until, false)),
    'first_generation', count(*) FILTER (WHERE f.generated_at < f.until),
    'pricing_opened', count(*) FILTER (WHERE f.pricing_at < f.until),
    'checkout_started', count(*) FILTER (WHERE f.checkout_at < f.until),
    'paid', count(*) FILTER (WHERE f.paid_at < f.until),
    'unfinished', count(*) FILTER (WHERE f.until > now()),
    'ever', jsonb_build_object(
      'credits_granted', count(*) FILTER (WHERE f.granted_at IS NOT NULL),
      'credits_withheld', count(*) FILTER (WHERE f.withheld),
      'offer_not_taken', count(*) FILTER (WHERE f.offer_shown AND f.granted_at IS NULL),
      'first_generation', count(*) FILTER (WHERE f.generated_at IS NOT NULL),
      'pricing_opened', count(*) FILTER (WHERE f.pricing_at IS NOT NULL),
      'checkout_started', count(*) FILTER (WHERE f.checkout_at IS NOT NULL),
      'paid', count(*) FILTER (WHERE f.paid_at IS NOT NULL)
    ),
    'revenue', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', r.currency, 'amount', r.amount) ORDER BY r.amount DESC, r.currency) FROM revenue r), '[]'::jsonb),
    'products', coalesce((SELECT jsonb_agg(DISTINCT e.product ORDER BY e.product) FROM everyone e), '[]'::jsonb)
  )
  FROM f;
$$;

COMMENT ON FUNCTION public.funnel_accounts(timestamptz, timestamptz, integer, uuid[], text) IS
  'The account funnel: the accounts that signed up in a range (optionally on one product) and how many reached each step within N days and ever, with their revenue per currency. Service role only. Migration 891.';

REVOKE ALL ON FUNCTION public.funnel_accounts(timestamptz, timestamptz, integer, uuid[], text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.funnel_accounts(timestamptz, timestamptz, integer, uuid[], text) FROM anon;
REVOKE ALL ON FUNCTION public.funnel_accounts(timestamptz, timestamptz, integer, uuid[], text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_accounts(timestamptz, timestamptz, integer, uuid[], text) TO service_role;

CREATE OR REPLACE FUNCTION public.funnel_account_weeks(
  p_from timestamptz,
  p_to timestamptz,
  p_window_days integer,
  p_internal uuid[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'week', to_char(w.week, 'YYYY-MM-DD'),
    'signed_up', w.signed_up,
    'credits_granted', w.credits_granted,
    'first_generation', w.first_generation,
    'checkout_started', w.checkout_started,
    'paid', w.paid
  ) ORDER BY w.week), '[]'::jsonb)
  FROM (
    SELECT f.week,
           count(*) AS signed_up,
           count(*) FILTER (WHERE f.granted_at < f.until) AS credits_granted,
           count(*) FILTER (WHERE f.generated_at < f.until) AS first_generation,
           count(*) FILTER (WHERE f.checkout_at < f.until) AS checkout_started,
           count(*) FILTER (WHERE f.paid_at < f.until) AS paid
    -- Whole weeks: the Monday (Israel time) at or before p_from, to the Monday at or after p_to.
    FROM public.funnel_account_facts(
      date_trunc('week', p_from AT TIME ZONE 'Asia/Jerusalem') AT TIME ZONE 'Asia/Jerusalem',
      CASE
        WHEN date_trunc('week', p_to AT TIME ZONE 'Asia/Jerusalem') = p_to AT TIME ZONE 'Asia/Jerusalem' THEN p_to
        ELSE (date_trunc('week', p_to AT TIME ZONE 'Asia/Jerusalem') + interval '7 days') AT TIME ZONE 'Asia/Jerusalem'
      END,
      p_window_days, p_internal) f
    GROUP BY f.week
  ) w;
$$;

COMMENT ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) IS
  'The account funnel per sign-up week (Monday, Israel time), the range widened to whole weeks: signed up, and how many reached each step within N days. Service role only. Migration 891.';

REVOKE ALL ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) FROM anon;
REVOKE ALL ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) TO service_role;

-- From when each journey step is written: the first row of its kind, read through
-- (name, at). Revenue is the first payment counted by the rule of the revenue above (797's
-- live payments): before it, no payment had an amount of its own.
CREATE OR REPLACE FUNCTION public.funnel_steps_since()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'pricing_opened', (SELECT min(e.at) FROM public.journey_events e WHERE e.name = 'pricing_opened'),
    'checkout_started', (SELECT min(e.at) FROM public.journey_events e WHERE e.name = 'checkout_started'),
    'paid', (SELECT min(e.at) FROM public.journey_events e WHERE e.name = 'paid'),
    'revenue', (
      SELECT e.at
      FROM public.journey_events e
      WHERE e.name = 'paid'
        AND e.once_key LIKE 'paid:%'
        AND e.once_key NOT LIKE 'paid:ledger:%'
        AND coalesce(e.props ->> 'backfilled', 'false') <> 'true'
      ORDER BY e.at
      LIMIT 1
    )
  );
$$;

COMMENT ON FUNCTION public.funnel_steps_since() IS
  'From when each account-funnel step read from the journey is written (its first row), and the first live payment. Service role only. Migration 891.';

REVOKE ALL ON FUNCTION public.funnel_steps_since() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.funnel_steps_since() FROM anon;
REVOKE ALL ON FUNCTION public.funnel_steps_since() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_steps_since() TO service_role;
