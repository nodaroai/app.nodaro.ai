-- ============================================================================
-- Where the accounts came from, for the admin Users page (migrations 270, 795).
--
-- An account's first touch is profiles.first_touch_channel plus, for a value
-- written from the journey, the source of the account's first visit
-- (visitor_sessions.source: chatgpt, google, ...). The backend classifies
-- these raw facts into one source per account (ee/journey/touch-source.ts),
-- so these functions group and match on the raw facts only:
--
-- 1. journey_source_groups(): accounts that signed up in a range, grouped by
--    (first_touch_channel, first visit's channel, first visit's source): how
--    many signed up, how many paid (a 'paid' step written for a live Stripe
--    payment, ee/journey/track-payment.ts; a step backfilled from the credit
--    ledger, keyed 'paid:ledger:<row>' and marked backfilled, is left out, as
--    the per-user dashboard leaves it out, ee/journey/payment-liveness.ts), how
--    many signed up 30 days ago or more and, of those, how many came back to a
--    production site (not next.*) 30 days or more after signing up, and what
--    they paid per currency: gross, refunds not taken off (a refund is stored
--    against the refund id, not tied to a payment step).
-- 2. journey_source_members(): a page of the accounts of a range whose raw
--    facts are one of the given groups, sorted as the Users table sorts, and
--    how many there are: the table's source filter.
-- 3. journey_user_first_touch(): the raw facts of up to 200 accounts, and
--    their last touch, for the rows on screen.
--
-- Read by the admin panel through the backend only: service role.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.journey_source_groups(p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH cohort AS (
    SELECT p.id, p.created_at, p.first_touch_channel AS slug, fv.channel AS visit_channel, fv.source AS visit_source
    FROM public.profiles p
    LEFT JOIN LATERAL (
      SELECT s.channel, s.source
      FROM public.visitor_sessions s
      WHERE s.user_id = p.id AND p.first_touch_channel IS NOT NULL
      ORDER BY s.started_at
      LIMIT 1
    ) fv ON true
    WHERE (p_from IS NULL OR p.created_at >= p_from)
      AND (p_to IS NULL OR p.created_at < p_to)
  ),
  pay AS (
    SELECT e.user_id,
           lower(coalesce(e.props ->> 'currency', 'usd')) AS currency,
           sum(CASE WHEN (e.props ->> 'amount') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (e.props ->> 'amount')::numeric ELSE 0 END) AS amount
    FROM public.journey_events e
    JOIN cohort c ON c.id = e.user_id
    WHERE e.name = 'paid'
      AND e.once_key LIKE 'paid:%'
      AND e.once_key NOT LIKE 'paid:ledger:%'
      AND coalesce(e.props ->> 'backfilled', 'false') <> 'true'
    GROUP BY 1, 2
  ),
  marked AS (
    SELECT c.slug, c.visit_channel, c.visit_source,
           EXISTS (SELECT 1 FROM pay WHERE pay.user_id = c.id) AS is_paid,
           c.created_at <= now() - interval '30 days' AS is_eligible,
           (c.created_at <= now() - interval '30 days' AND EXISTS (
             SELECT 1 FROM public.visitor_sessions s
             WHERE s.user_id = c.id
               AND s.started_at >= c.created_at + interval '30 days'
               AND s.site NOT LIKE 'next.%'
           )) AS is_active
    FROM cohort c
  ),
  counts AS (
    SELECT m.slug, m.visit_channel, m.visit_source,
           count(*) AS signed_up,
           count(*) FILTER (WHERE m.is_paid) AS paid,
           count(*) FILTER (WHERE m.is_eligible) AS eligible,
           count(*) FILTER (WHERE m.is_active) AS active
    FROM marked m
    GROUP BY 1, 2, 3
  ),
  revenue AS (
    SELECT g.slug, g.visit_channel, g.visit_source,
           jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amount, 'customers', g.customers) ORDER BY g.amount DESC) AS revenue
    FROM (
      SELECT c.slug, c.visit_channel, c.visit_source, pay.currency, sum(pay.amount) AS amount, count(DISTINCT pay.user_id) AS customers
      FROM cohort c
      JOIN pay ON pay.user_id = c.id
      GROUP BY 1, 2, 3, 4
    ) g
    GROUP BY 1, 2, 3
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'slug', k.slug,
    'visit_channel', k.visit_channel,
    'visit_source', k.visit_source,
    'signed_up', k.signed_up,
    'paid', k.paid,
    'eligible', k.eligible,
    'active', k.active,
    'revenue', coalesce(r.revenue, '[]'::jsonb)
  ) ORDER BY k.signed_up DESC), '[]'::jsonb)
  FROM counts k
  LEFT JOIN revenue r
    ON r.slug IS NOT DISTINCT FROM k.slug
   AND r.visit_channel IS NOT DISTINCT FROM k.visit_channel
   AND r.visit_source IS NOT DISTINCT FROM k.visit_source;
$$;

COMMENT ON FUNCTION public.journey_source_groups(timestamptz, timestamptz) IS
  'Accounts that signed up in a range, grouped by their raw first-touch facts: signed up, paid (live payment steps only), eligible and active after 30 days, gross revenue per currency. Service role only. Migration 797.';

REVOKE ALL ON FUNCTION public.journey_source_groups(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.journey_source_groups(timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.journey_source_groups(timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.journey_source_groups(timestamptz, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.journey_source_members(
  p_from timestamptz,
  p_to timestamptz,
  p_groups jsonb,
  p_search text DEFAULT NULL,
  p_sort text DEFAULT 'created_at',
  p_desc boolean DEFAULT true,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH wanted AS (
    SELECT g ->> 'slug' AS slug, g ->> 'visit_channel' AS visit_channel, g ->> 'visit_source' AS visit_source
    FROM jsonb_array_elements(coalesce(p_groups, '[]'::jsonb)) g
  ),
  cohort AS (
    SELECT p.id, p.created_at, p.email::text AS email, p.full_name::text AS full_name, p.subscription_tier::text AS subscription_tier, p.role::text AS role,
           p.subscription_credits, p.topup_credits, p.total_credits, p.daily_spent_credits,
           p.first_touch_channel AS slug, fv.channel AS visit_channel, fv.source AS visit_source
    FROM public.profiles p
    LEFT JOIN LATERAL (
      SELECT s.channel, s.source
      FROM public.visitor_sessions s
      WHERE s.user_id = p.id AND p.first_touch_channel IS NOT NULL
      ORDER BY s.started_at
      LIMIT 1
    ) fv ON true
    WHERE (p_from IS NULL OR p.created_at >= p_from)
      AND (p_to IS NULL OR p.created_at < p_to)
  ),
  matched AS (
    SELECT c.*
    FROM cohort c
    WHERE EXISTS (
        SELECT 1 FROM wanted w
        WHERE w.slug IS NOT DISTINCT FROM c.slug
          AND w.visit_channel IS NOT DISTINCT FROM c.visit_channel
          AND w.visit_source IS NOT DISTINCT FROM c.visit_source
      )
      AND (
        p_search IS NULL
        OR position(lower(p_search) IN lower(coalesce(c.email, ''))) > 0
        OR position(lower(p_search) IN lower(coalesce(c.full_name, ''))) > 0
      )
  ),
  ranked AS (
    SELECT m.id,
           row_number() OVER (ORDER BY
             CASE WHEN NOT p_desc THEN CASE p_sort WHEN 'email' THEN m.email WHEN 'tier' THEN m.subscription_tier WHEN 'role' THEN m.role END END ASC NULLS LAST,
             CASE WHEN p_desc THEN CASE p_sort WHEN 'email' THEN m.email WHEN 'tier' THEN m.subscription_tier WHEN 'role' THEN m.role END END DESC NULLS LAST,
             CASE WHEN NOT p_desc THEN CASE p_sort
               WHEN 'subscription_credits' THEN m.subscription_credits::numeric
               WHEN 'topup_credits' THEN m.topup_credits::numeric
               WHEN 'total_credits' THEN m.total_credits::numeric
               WHEN 'daily_spent_credits' THEN m.daily_spent_credits::numeric
               WHEN 'created_at' THEN extract(epoch FROM m.created_at)::numeric
             END END ASC NULLS LAST,
             CASE WHEN p_desc THEN CASE p_sort
               WHEN 'subscription_credits' THEN m.subscription_credits::numeric
               WHEN 'topup_credits' THEN m.topup_credits::numeric
               WHEN 'total_credits' THEN m.total_credits::numeric
               WHEN 'daily_spent_credits' THEN m.daily_spent_credits::numeric
               WHEN 'created_at' THEN extract(epoch FROM m.created_at)::numeric
             END END DESC NULLS LAST,
             m.id
           ) AS rn
    FROM matched m
  )
  SELECT jsonb_build_object(
    'ids', coalesce((
      SELECT jsonb_agg(r.id ORDER BY r.rn) FROM ranked r
      WHERE r.rn > greatest(p_offset, 0) AND r.rn <= greatest(p_offset, 0) + least(greatest(p_limit, 0), 200)
    ), '[]'::jsonb),
    'total', (SELECT count(*) FROM matched)
  );
$$;

COMMENT ON FUNCTION public.journey_source_members(timestamptz, timestamptz, jsonb, text, text, boolean, integer, integer) IS
  'A page of the accounts of a range whose raw first-touch facts are one of the given groups, in the Users table''s sort, and their count. Service role only. Migration 797.';

REVOKE ALL ON FUNCTION public.journey_source_members(timestamptz, timestamptz, jsonb, text, text, boolean, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.journey_source_members(timestamptz, timestamptz, jsonb, text, text, boolean, integer, integer) FROM anon;
REVOKE ALL ON FUNCTION public.journey_source_members(timestamptz, timestamptz, jsonb, text, text, boolean, integer, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.journey_source_members(timestamptz, timestamptz, jsonb, text, text, boolean, integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.journey_user_first_touch(p_user_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'slug', p.first_touch_channel,
    'visit_channel', fv.channel,
    'visit_source', fv.source,
    'last', p.last_touch_channel
  )), '[]'::jsonb)
  FROM public.profiles p
  LEFT JOIN LATERAL (
    SELECT s.channel, s.source
    FROM public.visitor_sessions s
    WHERE s.user_id = p.id AND p.first_touch_channel IS NOT NULL
    ORDER BY s.started_at
    LIMIT 1
  ) fv ON true
  WHERE p.id = ANY (p_user_ids[1:200]);
$$;

COMMENT ON FUNCTION public.journey_user_first_touch(uuid[]) IS
  'The raw first-touch facts and the last touch of up to 200 accounts, for the Users table. Service role only. Migration 797.';

REVOKE ALL ON FUNCTION public.journey_user_first_touch(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.journey_user_first_touch(uuid[]) FROM anon;
REVOKE ALL ON FUNCTION public.journey_user_first_touch(uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.journey_user_first_touch(uuid[]) TO service_role;
