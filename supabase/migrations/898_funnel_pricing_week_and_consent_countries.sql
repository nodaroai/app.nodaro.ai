-- ============================================================================
-- 898 — the admin funnel: opened pricing per sign-up week, and how many
-- visitors allow tracking per country (Cloud only; ee/routes/admin-funnel.ts).
--
-- 1. funnel_account_weeks() (891) also answers `pricing_opened`: how many of
--    the week's accounts opened the pricing within N days of signing up, read
--    from the same facts as every other column (funnel_account_facts()).
--    Nothing else about it changes.
--
-- 2. funnel_consent_by_country(): per country, the visitor-days of production's
--    sites counted without cookies (site_step_counts, 892: the every-site
--    'visit' rows, signed out and signed in) beside the visitor-days recorded
--    for visitors who allowed tracking (visitor_sessions, 795). A consented
--    visitor-day is placed in the country of its first visit that day, as the
--    counter places one in the country of its first counted step that day.
--    '??' is a visitor-day whose country is not known, on either side.
--
-- Functions alone: no table is locked. Read by the backend only: service role.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

-- ── 1. Opened pricing per sign-up week ──────────────────────────────────────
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
    'pricing_opened', w.pricing_opened,
    'checkout_started', w.checkout_started,
    'paid', w.paid
  ) ORDER BY w.week), '[]'::jsonb)
  FROM (
    SELECT f.week,
           count(*) AS signed_up,
           count(*) FILTER (WHERE f.granted_at < f.until) AS credits_granted,
           count(*) FILTER (WHERE f.generated_at < f.until) AS first_generation,
           count(*) FILTER (WHERE f.pricing_at < f.until) AS pricing_opened,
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
  'The account funnel per sign-up week (Monday, Israel time), the range widened to whole weeks: signed up, and how many reached each step (opened pricing included) within N days. Service role only. Migrations 891, 898.';

REVOKE ALL ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) FROM anon;
REVOKE ALL ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[]) TO service_role;

-- ── 2. Visitors who allow tracking, per country ─────────────────────────────
-- p_from_day..p_to_day are the range's UTC days, both included; the visits
-- are those that started from the first day's midnight to the midnight after
-- the last, on production's sites (a staging copy's host starts `next.`).
-- The counts are read through (env, mark, day), the visits through started_at.
CREATE OR REPLACE FUNCTION public.funnel_consent_by_country(
  p_from_day date,
  p_to_day date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH counted AS (
    SELECT c.country, sum(c.count) AS visitor_days
    FROM public.site_step_counts c
    WHERE c.env = 'production' AND c.mark = 'visit' AND c.site = '*'
      AND c.day >= p_from_day AND c.day <= p_to_day AND c.count > 0
    GROUP BY c.country
  ),
  firsts AS (
    SELECT DISTINCT ON (s.visitor_id, (s.started_at AT TIME ZONE 'UTC')::date)
           coalesce(s.country, '??') AS country
    FROM public.visitor_sessions s
    WHERE s.started_at >= p_from_day::timestamp AT TIME ZONE 'UTC'
      AND s.started_at < (p_to_day + 1)::timestamp AT TIME ZONE 'UTC'
      AND s.site NOT LIKE 'next.%'
    ORDER BY s.visitor_id, (s.started_at AT TIME ZONE 'UTC')::date, s.started_at
  ),
  consented AS (
    SELECT f.country, count(*) AS visitor_days FROM firsts f GROUP BY f.country
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'country', x.country,
    'visitor_days', x.visitor_days,
    'consented_days', x.consented_days
  ) ORDER BY x.visitor_days DESC, x.country), '[]'::jsonb)
  FROM (
    SELECT coalesce(a.country, b.country) AS country,
           coalesce(a.visitor_days, 0) AS visitor_days,
           coalesce(b.visitor_days, 0) AS consented_days
    FROM counted a
    FULL JOIN consented b ON b.country = a.country
  ) x;
$$;

COMMENT ON FUNCTION public.funnel_consent_by_country(date, date) IS
  'Per country, production''s visitor-days counted without cookies (every site, signed out and signed in) beside the visitor-days recorded for visitors who allowed tracking, over a range of UTC days. Service role only. Migration 898.';

REVOKE EXECUTE ON FUNCTION public.funnel_consent_by_country(date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.funnel_consent_by_country(date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.funnel_consent_by_country(date, date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_consent_by_country(date, date) TO service_role;
