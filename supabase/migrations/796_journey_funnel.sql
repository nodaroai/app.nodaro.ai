-- ============================================================================
-- The admin funnel over the acquisition journey (migration 795).
--
-- 1. journey_funnel(): for the visitors whose first visit in a range matches
--    the filters (channel, source, campaign, landing page), how many of their
--    accounts reached each step in that range: signed up, took the free
--    credits, ran their first generation (their first job ever, from jobs),
--    opened a checkout, paid; and what they paid, per currency. Plus the
--    sources, campaigns and landing pages of the range, for the filters.
-- 2. journey_channel_mix(): per channel of the first visit in a range, how
--    many visitors arrived and how many of their accounts paid in it. The
--    funnel's cards (best paying, most visitors, fastest growing) read it for
--    the range and for the one before it.
--
-- A visitor is attributed to the channel of its FIRST visit in the range, so
-- the channels add up to the total. Visits to non-production hosts (next.*)
-- are left out. Each step is counted on its own (an
-- account that paid without taking the free credits still counts as paid).
--
-- Read by the admin panel through the backend only: service role.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.journey_funnel(
  p_from timestamptz,
  p_to timestamptz,
  p_channels text[] DEFAULT NULL,
  p_source text DEFAULT NULL,
  p_campaign text DEFAULT NULL,
  p_landing text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH first_visit AS (
    SELECT DISTINCT ON (s.visitor_id)
      s.visitor_id, s.channel, s.source, s.utm_campaign, s.landing_path
    FROM public.visitor_sessions s
    WHERE s.started_at >= p_from AND s.started_at < p_to
      -- Only the production sites count (next.* and previews are left out).
      AND s.site NOT LIKE 'next.%'
    ORDER BY s.visitor_id, s.started_at
  ),
  cohort AS (
    SELECT f.visitor_id
    FROM first_visit f
    WHERE (p_channels IS NULL OR f.channel = ANY (p_channels))
      AND (p_source IS NULL OR f.source = p_source)
      AND (p_campaign IS NULL OR f.utm_campaign = p_campaign)
      AND (p_landing IS NULL OR f.landing_path = p_landing)
  ),
  members AS (
    SELECT DISTINCT s.user_id
    FROM public.visitor_sessions s
    JOIN cohort c ON c.visitor_id = s.visitor_id
    WHERE s.user_id IS NOT NULL
  ),
  steps AS (
    SELECT e.user_id, e.name, e.props
    FROM public.journey_events e
    JOIN members m ON m.user_id = e.user_id
    WHERE e.at >= p_from AND e.at < p_to
      AND e.name IN ('signup', 'credits_claimed', 'checkout_started', 'paid')
  ),
  first_jobs AS (
    SELECT j.user_id
    FROM public.jobs j
    JOIN members m ON m.user_id = j.user_id
    GROUP BY j.user_id
    HAVING min(j.created_at) >= p_from AND min(j.created_at) < p_to
  ),
  revenue AS (
    SELECT lower(coalesce(st.props ->> 'currency', 'usd')) AS currency,
           sum(CASE WHEN (st.props ->> 'amount') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (st.props ->> 'amount')::numeric ELSE 0 END) AS amount
    FROM steps st
    WHERE st.name = 'paid'
    GROUP BY 1
  ),
  top_sources AS (
    SELECT f.source AS value FROM first_visit f WHERE f.source IS NOT NULL
    GROUP BY f.source ORDER BY count(*) DESC, f.source LIMIT 50
  ),
  top_campaigns AS (
    SELECT f.utm_campaign AS value FROM first_visit f WHERE f.utm_campaign IS NOT NULL
    GROUP BY f.utm_campaign ORDER BY count(*) DESC, f.utm_campaign LIMIT 50
  ),
  top_landings AS (
    SELECT f.landing_path AS value FROM first_visit f
    GROUP BY f.landing_path ORDER BY count(*) DESC, f.landing_path LIMIT 50
  )
  SELECT jsonb_build_object(
    'visitors', (SELECT count(*) FROM cohort),
    'signed_up', (SELECT count(DISTINCT user_id) FROM steps WHERE name = 'signup'),
    'credits_claimed', (SELECT count(DISTINCT user_id) FROM steps WHERE name = 'credits_claimed'),
    'first_generation', (SELECT count(*) FROM first_jobs),
    'checkout_started', (SELECT count(DISTINCT user_id) FROM steps WHERE name = 'checkout_started'),
    'paid', (SELECT count(DISTINCT user_id) FROM steps WHERE name = 'paid'),
    'revenue', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', r.currency, 'amount', r.amount) ORDER BY r.amount DESC) FROM revenue r), '[]'::jsonb),
    'sources', coalesce((SELECT jsonb_agg(t.value) FROM top_sources t), '[]'::jsonb),
    'campaigns', coalesce((SELECT jsonb_agg(t.value) FROM top_campaigns t), '[]'::jsonb),
    'landings', coalesce((SELECT jsonb_agg(t.value) FROM top_landings t), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.journey_funnel(timestamptz, timestamptz, text[], text, text, text) IS
  'The admin funnel: visitors of a range (by their first visit in it, filtered) and how many of their accounts reached each step in it. Service role only. Migration 796.';

REVOKE ALL ON FUNCTION public.journey_funnel(timestamptz, timestamptz, text[], text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.journey_funnel(timestamptz, timestamptz, text[], text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.journey_funnel(timestamptz, timestamptz, text[], text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.journey_funnel(timestamptz, timestamptz, text[], text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.journey_channel_mix(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (channel text, visitors bigint, paid bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH first_visit AS (
    SELECT DISTINCT ON (s.visitor_id) s.visitor_id, s.channel
    FROM public.visitor_sessions s
    WHERE s.started_at >= p_from AND s.started_at < p_to
      -- Only the production sites count (next.* and previews are left out).
      AND s.site NOT LIKE 'next.%'
    ORDER BY s.visitor_id, s.started_at
  ),
  members AS (
    SELECT DISTINCT f.channel, s.user_id
    FROM first_visit f
    JOIN public.visitor_sessions s ON s.visitor_id = f.visitor_id
    WHERE s.user_id IS NOT NULL
  ),
  payers AS (
    SELECT DISTINCT e.user_id
    FROM public.journey_events e
    WHERE e.name = 'paid' AND e.at >= p_from AND e.at < p_to AND e.user_id IS NOT NULL
  )
  SELECT f.channel,
         count(*)::bigint AS visitors,
         (SELECT count(*) FROM members m JOIN payers p ON p.user_id = m.user_id WHERE m.channel = f.channel)::bigint AS paid
  FROM first_visit f
  GROUP BY f.channel
  ORDER BY visitors DESC;
$$;

COMMENT ON FUNCTION public.journey_channel_mix(timestamptz, timestamptz) IS
  'Per channel of the first visit in a range: visitors, and their accounts that paid in it. Service role only. Migration 796.';

REVOKE ALL ON FUNCTION public.journey_channel_mix(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.journey_channel_mix(timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.journey_channel_mix(timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.journey_channel_mix(timestamptz, timestamptz) TO service_role;
