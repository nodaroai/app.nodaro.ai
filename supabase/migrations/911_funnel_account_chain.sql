-- ============================================================================
-- The account funnel as one chain, in order.
--
-- funnel_accounts() (891) counts each step on its own: an account that paid
-- without taking the free credits still counts as paid, and one that opened the
-- pricing before it made anything counts as having opened it. That answers "how
-- many reached each step", not "how many went the whole way". This migration
-- adds the second reading beside the first, over the same accounts.
--
-- The chain of an account that signed up in the range:
--
--   signed_up         - the account.
--   credits_granted   - its sign-up grant.
--   first_generation  - the first thing it asked for itself AT OR AFTER the
--                       grant (871's rule, as 891 reads it).
--   pricing_opened    - the first time it opened the pricing AT OR AFTER that
--                       generation.
--   checkout_started  - the first live checkout AT OR AFTER that pricing.
--   paid              - the first payment AT OR AFTER that checkout.
--
-- Each step is the first of its kind after the step before it, not the first
-- ever: an account that looked at the pricing on its first minute and again
-- after it made something is in the chain, by the second look. A step is
-- counted when it happened within p_window_days of signing up ('chain'), and at
-- any time since ('chain_ever').
--
-- p_as_of reads the same accounts as they stood at an earlier moment: only the
-- accounts that had signed up by then, and only the steps that had happened by
-- then. A range of last week read as of a week ago has had exactly the time
-- this week's range has had today, so the two can be compared. NULL is now.
--
-- 'own' is each step on its own (891's reading) under the same p_as_of, so the
-- two readings of an earlier moment come from one call.
--
-- 1. funnel_first_asked(): the first thing an account asked for itself at or
--    after a moment. The rule is 891's (funnel_account_facts.generated_at); the
--    behaviour proof holds the two to the same answer.
-- 2. funnel_account_chain(): the counts.
--
-- Functions alone: no table is locked.
--
-- Read by the admin panel through the backend only: service role.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

-- The first thing the account asked for itself at or after p_since, by the rule
-- of funnel_account_facts() (891): the earliest of its own runs, the workflow
-- runs it started, the films no workflow started, and what it asked for that
-- has been deleted since. Each is read through its per-account index.
CREATE OR REPLACE FUNCTION public.funnel_first_asked(
  p_user uuid,
  p_since timestamptz
)
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$
  SELECT least(
    (SELECT j.created_at
     FROM public.jobs j
     WHERE j.user_id = p_user AND j.created_at >= p_since
       AND j.parent_job_id IS NULL AND j.workflow_execution_id IS NULL AND j.pipeline_id IS NULL
       AND coalesce((SELECT r.asked FROM public.analytics_counted_runs() r WHERE r.run = j.id LIMIT 1), false)
     ORDER BY j.created_at
     LIMIT 1),
    (SELECT min(d.created_at)
     FROM public.analytics_deleted_runs d
     WHERE d.user_id = p_user AND d.asked AND d.created_at >= p_since),
    (SELECT min(w.created_at)
     FROM public.workflow_executions w
     WHERE w.user_id = p_user AND w.created_at >= p_since
       AND public.analytics_is_asked(w.is_component_execution, w.trigger_type)),
    (SELECT min(fl.created_at)
     FROM public.pipelines fl
     WHERE fl.user_id = p_user AND fl.created_at >= p_since AND fl.workflow_execution_id IS NULL),
    (SELECT min(a.asked_at)
     FROM public.analytics_deleted_asks a
     WHERE a.user_id = p_user AND a.asked_at >= p_since)
  );
$$;

COMMENT ON FUNCTION public.funnel_first_asked(uuid, timestamptz) IS
  'The first thing an account asked for itself at or after a moment, by the rule of funnel_account_facts(). Service role only. Migration 911.';

REVOKE ALL ON FUNCTION public.funnel_first_asked(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.funnel_first_asked(uuid, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.funnel_first_asked(uuid, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_first_asked(uuid, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.funnel_account_chain(
  p_from timestamptz,
  p_to timestamptz,
  p_window_days integer,
  p_internal uuid[] DEFAULT '{}',
  p_product text DEFAULT NULL,
  p_as_of timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH f AS MATERIALIZED (
    SELECT e.*,
           -- What had happened by p_as_of, within the window and at any time.
           least(e.until, coalesce(p_as_of, 'infinity'::timestamptz)) AS lim,
           coalesce(p_as_of, 'infinity'::timestamptz) AS seen
    FROM public.funnel_account_facts(p_from, p_to, p_window_days, p_internal) e
    WHERE (p_product IS NULL OR e.product = p_product)
      AND (p_as_of IS NULL OR e.created_at < p_as_of)
  ),
  g AS (
    SELECT f.*,
           -- The account's first generation is nearly always after its grant, and is then the
           -- first one after it. Only an account that made something before the grant is looked
           -- up again.
           CASE
             WHEN f.granted_at IS NULL OR f.generated_at IS NULL THEN NULL
             WHEN f.generated_at >= f.granted_at THEN f.generated_at
             ELSE public.funnel_first_asked(f.user_id, f.granted_at)
           END AS c_generated
    FROM f
  ),
  c AS (
    -- Each read through (user_id, at). A step with no step before it compares with NULL and finds nothing.
    SELECT g.*, pr.at AS c_pricing, ck.at AS c_checkout, pd.at AS c_paid
    FROM g
    LEFT JOIN LATERAL (
      SELECT min(e.at) AS at FROM public.journey_events e
      WHERE e.user_id = g.user_id AND e.name = 'pricing_opened' AND e.at >= g.c_generated
    ) pr ON true
    LEFT JOIN LATERAL (
      SELECT min(e.at) AS at FROM public.journey_events e
      WHERE e.user_id = g.user_id AND e.name = 'checkout_started'
        AND coalesce(e.props ->> 'livemode', '') <> 'false' AND e.at >= pr.at
    ) ck ON true
    LEFT JOIN LATERAL (
      SELECT min(e.at) AS at FROM public.journey_events e
      WHERE e.user_id = g.user_id AND e.name = 'paid' AND e.at >= ck.at
    ) pd ON true
  )
  SELECT jsonb_build_object(
    'signed_up', count(*),
    'unfinished', count(*) FILTER (WHERE c.until > coalesce(p_as_of, now())),
    'own', jsonb_build_object(
      'credits_granted', count(*) FILTER (WHERE c.granted_at < c.lim),
      'first_generation', count(*) FILTER (WHERE c.generated_at < c.lim),
      'pricing_opened', count(*) FILTER (WHERE c.pricing_at < c.lim),
      'checkout_started', count(*) FILTER (WHERE c.checkout_at < c.lim),
      'paid', count(*) FILTER (WHERE c.paid_at < c.lim)
    ),
    'chain', jsonb_build_object(
      'credits_granted', count(*) FILTER (WHERE c.granted_at < c.lim),
      'first_generation', count(*) FILTER (WHERE c.c_generated < c.lim),
      'pricing_opened', count(*) FILTER (WHERE c.c_pricing < c.lim),
      'checkout_started', count(*) FILTER (WHERE c.c_checkout < c.lim),
      'paid', count(*) FILTER (WHERE c.c_paid < c.lim)
    ),
    'chain_ever', jsonb_build_object(
      'credits_granted', count(*) FILTER (WHERE c.granted_at < c.seen),
      'first_generation', count(*) FILTER (WHERE c.c_generated < c.seen),
      'pricing_opened', count(*) FILTER (WHERE c.c_pricing < c.seen),
      'checkout_started', count(*) FILTER (WHERE c.c_checkout < c.seen),
      'paid', count(*) FILTER (WHERE c.c_paid < c.seen)
    )
  )
  FROM c;
$$;

COMMENT ON FUNCTION public.funnel_account_chain(timestamptz, timestamptz, integer, uuid[], text, timestamptz) IS
  'The account funnel as one chain: of the accounts that signed up in a range, how many took each step after the step before it, within N days and ever, as they stood at a moment (now when none is given); and each step on its own at that moment. Service role only. Migration 911.';

REVOKE ALL ON FUNCTION public.funnel_account_chain(timestamptz, timestamptz, integer, uuid[], text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.funnel_account_chain(timestamptz, timestamptz, integer, uuid[], text, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.funnel_account_chain(timestamptz, timestamptz, integer, uuid[], text, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_account_chain(timestamptz, timestamptz, integer, uuid[], text, timestamptz) TO service_role;
